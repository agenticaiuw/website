import { diffHunks, diffLines, type DiffHunk } from '../diff.ts';
import { all, first, nowIso } from './db.ts';
import { freshSignedAt, hexToBytes, verifyAssertion, verifyCommitProof, type PasskeyProof } from './passkeys.ts';

const enc = new TextEncoder();

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * signed:   the author's own device signed it (passkey), and the hash chain is intact.
 * verified: the Hub vouches for it (server HMAC), and the hash chain is intact; no device signature.
 * legacy:   saved before signing existed.
 * invalid:  something was changed after the fact.
 */
export type CommitStatus = 'signed' | 'verified' | 'legacy' | 'invalid';

export type SignerColumns = { signer_key: string; signer_auth_data: string; signer_client_data: string; signer_signature: string };

export type CommitRecord = SignerColumns & {
	id: number;
	page_id: number;
	body: string;
	edited_by: number | null;
	edited_at: string;
	note: string;
	name: string | null;
	commit_hash: string;
	parent_hash: string;
	signature: string;
};

export type CommitSigner = { keyId: string; label: string; fingerprint: string; revoked: boolean };

export type CommitEntry = {
	id: number;
	shortHash: string;
	commitHash: string;
	parentHash: string;
	status: CommitStatus;
	signer: CommitSigner | null;
	edited_at: string;
	edited_by: number | null;
	name: string | null;
	note: string;
	added: number;
	removed: number;
	hunks: DiffHunk[];
};

export async function computeCommitHash(input: { pageId: number; parentHash: string; editedBy: number | null; editedAt: string; note: string; body: string }) {
	const payload = ['kb-commit-v1', String(input.pageId), input.parentHash, String(input.editedBy ?? 0), input.editedAt, input.note, input.body].join('\n\0\n');
	return hex(await crypto.subtle.digest('SHA-256', enc.encode(payload)));
}

export async function signCommit(secret: string, commitHash: string, editedBy: number | null, editedAt: string) {
	const key = await crypto.subtle.importKey('raw', enc.encode(secret || 'dev-secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`kb-sig-v1:${commitHash}:${editedBy ?? 0}:${editedAt}`));
	return hex(sig);
}

type KeyRow = { id: string; member_id: number; public_key: string; alg: number; label: string; fingerprint: string; revoked_at: string };

/** Loads the passkeys that signed any of these rows, by id. */
export async function signerKeys(db: D1Database, rows: SignerColumns[]) {
	const ids = [...new Set(rows.map((r) => r.signer_key).filter(Boolean))];
	if (!ids.length) return new Map<string, KeyRow>();
	const keys = await all<KeyRow>(db, `SELECT id, member_id, public_key, alg, label, fingerprint, revoked_at FROM member_passkeys WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids).catch(() => []);
	return new Map(keys.map((k) => [k.id, k]));
}

/**
 * Re-checks one commit: hash chain, the Hub's HMAC, and (if present) the author's device signature
 * over the commit hash with a passkey that belongs to the author.
 */
export async function checkCommit(
	row: SignerColumns & { commit_hash: string; parent_hash: string; signature: string; edited_by: number | null; edited_at: string },
	expectedParentHash: string,
	expectedHash: string,
	secret: string,
	keys: Map<string, KeyRow>
): Promise<{ status: CommitStatus; signer: CommitSigner | null }> {
	if (!row.commit_hash && !row.signature) return { status: 'legacy', signer: null };
	if (row.parent_hash !== expectedParentHash || expectedHash !== row.commit_hash) return { status: 'invalid', signer: null };
	if ((await signCommit(secret, row.commit_hash, row.edited_by, row.edited_at)) !== row.signature) return { status: 'invalid', signer: null };
	if (!row.signer_key) return { status: 'verified', signer: null };
	const key = keys.get(row.signer_key);
	if (!key || key.member_id !== row.edited_by) return { status: 'invalid', signer: null };
	const res = await verifyAssertion(key, { authenticatorData: row.signer_auth_data, clientDataJSON: row.signer_client_data, signature: row.signer_signature }, hexToBytes(row.commit_hash));
	if (!res.ok) return { status: 'invalid', signer: null };
	return { status: 'signed', signer: { keyId: key.id, label: key.label, fingerprint: key.fingerprint, revoked: !!key.revoked_at } };
}

export type CommitProof = PasskeyProof & { signedAt: string };

export type CommitResult = { ok: true; id: number; commitHash: string; signed: boolean } | { ok: false; reason: 'stale' | 'signature' | 'expired' };

/** The newest note commit on a page, for hashing the next one onto it. */
export const latestCommit = (db: D1Database, pageId: number) =>
	first<{ id: number; commit_hash: string }>(db, 'SELECT id, commit_hash FROM kb_versions WHERE page_id = ? ORDER BY id DESC LIMIT 1', pageId);

/**
 * Commits a new hash-chained revision. With `proof` (a passkey signature made in the browser over
 * the commit hash the Hub prepared), it's stored as signed by the author; without, the Hub's HMAC alone vouches for it.
 */
export async function commitRevision(
	db: D1Database,
	secret: string,
	input: { pageId: number; body: string; editedBy: number; note: string; expectedLatestId?: number | null },
	proof?: CommitProof | null,
	origin = ''
): Promise<CommitResult> {
	const latest = await latestCommit(db, input.pageId);
	if (input.expectedLatestId !== undefined && (latest?.id ?? 0) !== (input.expectedLatestId ?? 0)) return { ok: false, reason: 'stale' };
	const parentHash = latest?.commit_hash ?? '';
	if (proof && !freshSignedAt(proof.signedAt)) return { ok: false, reason: 'expired' };
	const editedAt = proof ? proof.signedAt : nowIso();
	const commitHash = await computeCommitHash({ pageId: input.pageId, parentHash, editedBy: input.editedBy, editedAt, note: input.note, body: input.body });
	if (proof) {
		const check = await verifyCommitProof(db, input.editedBy, commitHash, proof, origin);
		if (!check.ok) return { ok: false, reason: 'signature' };
	}
	const signature = await signCommit(secret, commitHash, input.editedBy, editedAt);
	const saved = await first<{ id: number }>(
		db,
		`INSERT INTO kb_revisions (page_id, body, edited_by, edited_at, note, commit_hash, parent_hash, signature, signer_key, signer_auth_data, signer_client_data, signer_signature)
		 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?10, ?11, ?12, ?13
		 WHERE (SELECT max(id) FROM kb_versions WHERE page_id = ?1) IS ?9 RETURNING id`,
		input.pageId,
		input.body,
		input.editedBy,
		editedAt,
		input.note,
		commitHash,
		parentHash,
		signature,
		latest?.id ?? null,
		proof?.credentialId ?? '',
		proof?.authenticatorData ?? '',
		proof?.clientDataJSON ?? '',
		proof?.signature ?? ''
	);
	return saved ? { ok: true, id: saved.id, commitHash, signed: !!proof } : { ok: false, reason: 'stale' };
}

/** GitHub-style commit log (newest first), each re-verified, with unified diffs. */
export async function commitLog(db: D1Database, secret: string, pageId: number, limit = 30): Promise<CommitEntry[]> {
	const rows = await all<CommitRecord>(
		db,
		`SELECT v.id, v.page_id, v.body, v.edited_by, v.edited_at, v.note, v.commit_hash, v.parent_hash, v.signature,
			v.signer_key, v.signer_auth_data, v.signer_client_data, v.signer_signature, m.name
		 FROM kb_revisions v LEFT JOIN members m ON m.id = v.edited_by
		 WHERE v.page_id = ? AND v.public_key IS NULL AND v.social_post_id IS NULL ORDER BY v.id DESC LIMIT ?`,
		pageId,
		limit + 1
	);
	const keys = await signerKeys(db, rows);
	const visible = rows.slice(0, limit);
	return Promise.all(
		visible.map(async (row, idx) => {
			const prev = rows[idx + 1] ?? null;
			const expectedHash = await computeCommitHash({ pageId: row.page_id, parentHash: row.parent_hash, editedBy: row.edited_by, editedAt: row.edited_at, note: row.note, body: row.body });
			const { status, signer } = await checkCommit(row, prev?.commit_hash ?? '', expectedHash, secret, keys);
			const { added, removed, lines } = diffLines(prev?.body ?? '', row.body);
			return {
				id: row.id,
				shortHash: row.commit_hash ? row.commit_hash.slice(0, 7) : `r${row.id}`,
				commitHash: row.commit_hash,
				parentHash: row.parent_hash,
				status,
				signer,
				edited_at: row.edited_at,
				edited_by: row.edited_by,
				name: row.name,
				note: row.note,
				added,
				removed,
				hunks: diffHunks(lines)
			};
		})
	);
}
