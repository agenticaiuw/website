import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { diffHunks, diffLines } from '../src/lib/diff.ts';
import { commitLog, commitRevision, computeCommitHash } from '../src/lib/server/kb-commits.ts';
import { verifyAssertion } from '../src/lib/server/passkeys.ts';

function fakeDb() {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
		INSERT INTO members VALUES (1, 'Evan Liu'), (2, 'Zahra Moosani');`);
	sql.exec(readFileSync(new URL('../migrations/0038_knowledge.sql', import.meta.url), 'utf8'));
	sql.exec(`ALTER TABLE kb_versions RENAME TO kb_revisions;
		ALTER TABLE kb_revisions ADD COLUMN public_key TEXT;
		ALTER TABLE kb_revisions ADD COLUMN social_post_id INTEGER;`);
	sql.exec(readFileSync(new URL('../migrations/0048_kb_signed_commits.sql', import.meta.url), 'utf8'));
	sql.exec('CREATE TABLE kb_structure_revisions (id INTEGER PRIMARY KEY);');
	sql.exec(readFileSync(new URL('../migrations/0050_passkeys.sql', import.meta.url), 'utf8'));
	sql.exec(`INSERT INTO kb_pages (slug, title, area, audience, sort) VALUES ('business', 'Business', 'Teams', 'members', 10);`);
	const db = {
		prepare: (q: string) => {
			let params: unknown[] = [];
			const stmt = {
				bind: (...p: unknown[]) => ((params = p), stmt),
				all: async () => ({ results: sql.prepare(q).all(...(params as never[])) }),
				first: async () => sql.prepare(q).get(...(params as never[])) ?? null,
				run: async () => ({ meta: { last_row_id: Number(sql.prepare(q).run(...(params as never[])).lastInsertRowid) } })
			};
			return stmt;
		}
	};
	return { sql, db: db as unknown as D1Database };
}

test('diffLines and diffHunks compute clean line-level additions and removals', () => {
	const d = diffLines('Line 1\nOld line\nLine 3', 'Line 1\nNew line\nExtra\nLine 3');
	assert.equal(d.added, 2);
	assert.equal(d.removed, 1);
	const hunks = diffHunks(d.lines, 1);
	assert.equal(hunks.length, 1);
	assert.equal(hunks[0].lines.some((l) => l.kind === 'del' && l.text === 'Old line'), true);
	assert.equal(hunks[0].lines.some((l) => l.kind === 'add' && l.text === 'New line'), true);
});

test('signed KB commits chain hashes, verify signatures, and detect tampering', async () => {
	const { sql, db } = fakeDb();
	const secret = 'test-secret-key';

	// Legacy unsigned revision first
	sql.exec(`INSERT INTO kb_versions (page_id, body, edited_by, note) VALUES (1, 'Initial text', 1, 'Initial import')`);

	const c1 = await commitRevision(db, secret, { pageId: 1, body: 'Initial text\nSponsor tier: $5k', editedBy: 1, note: 'Add sponsor tier', expectedLatestId: 1 });
	assert.ok(c1.ok);
	const c2 = await commitRevision(db, secret, { pageId: 1, body: 'Initial text\nSponsor tier: $10k', editedBy: 2, note: 'Raised tier to $10k', expectedLatestId: c1.id });
	assert.ok(c2.ok);
	assert.equal(c2.signed, false);

	// Stale commit rejected
	const stale = await commitRevision(db, secret, { pageId: 1, body: 'Conflict', editedBy: 1, note: 'Stale', expectedLatestId: c1.id });
	assert.deepEqual(stale, { ok: false, reason: 'stale' });

	const log = await commitLog(db, secret, 1);
	assert.equal(log.length, 3);
	assert.equal(log[0].status, 'verified');
	assert.equal(log[0].name, 'Zahra Moosani');
	assert.equal(log[0].parentHash, c1.commitHash);
	assert.equal(log[0].added, 1);
	assert.equal(log[0].removed, 1);
	assert.equal(log[1].status, 'verified');
	assert.equal(log[1].parentHash, '');
	assert.equal(log[2].status, 'legacy');

	// Tampering with body invalidates signature and hash
	sql.exec(`UPDATE kb_revisions SET body = 'Tampered body' WHERE id = ${c2.id}`);
	const tampered = await commitLog(db, secret, 1);
	assert.equal(tampered[0].status, 'invalid');
});

// ---------- passkey signing, simulated without a browser ----------

const b64url = (bytes: Uint8Array | ArrayBuffer) => Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString('base64url');
const sha256 = async (data: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));

/** WebCrypto gives r||s; authenticators send DER, which is what the Hub expects. */
function rawToDer(raw: Uint8Array) {
	const int = (b: Uint8Array) => {
		let i = 0;
		while (i < b.length - 1 && b[i] === 0) i++;
		let v = b.slice(i);
		if (v[0] & 0x80) v = Uint8Array.from([0, ...v]);
		return [0x02, v.length, ...v];
	};
	const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
	return Uint8Array.from([0x30, body.length, ...body]);
}

/** Acts like a phone's authenticator: signs `challenge` for `origin` with `key`. */
async function deviceSign(key: CryptoKey, challengeHex: string, origin: string, flags = 0x05) {
	const challenge = Uint8Array.from(Buffer.from(challengeHex, 'hex'));
	const clientData = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: b64url(challenge), origin, crossOrigin: false }));
	const auth = new Uint8Array(37);
	auth.set(await sha256(new TextEncoder().encode(new URL(origin).hostname)), 0);
	auth[32] = flags;
	const signed = new Uint8Array([...auth, ...(await sha256(clientData))]);
	const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, signed));
	return { authenticatorData: b64url(auth), clientDataJSON: b64url(clientData), signature: b64url(rawToDer(raw)) };
}

test('a passkey-signed commit shows as signed by its author, and forged or edited ones do not', async () => {
	const { sql, db } = fakeDb();
	const secret = 'test-secret-key';
	const origin = 'https://hub.agenticaiuw.com';
	const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
	const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
	sql.exec(`INSERT INTO member_passkeys (id, member_id, public_key, alg, label, fingerprint) VALUES ('cred-evan', 1, '${b64url(spki)}', -7, 'Evan’s iPhone', 'abcd1234abcd1234')`);

	// 1. The Hub prepares the exact commit (time + hash); 2. the device signs that hash; 3. the save checks it.
	const signedAt = new Date().toISOString();
	const body = 'Dues are $20 a quarter.';
	const note = 'Set dues';
	const hash = await computeCommitHash({ pageId: 1, parentHash: '', editedBy: 1, editedAt: signedAt, note, body });
	const sig = await deviceSign(pair.privateKey, hash, origin);
	assert.deepEqual(await verifyAssertion({ public_key: b64url(spki), alg: -7 }, sig, Uint8Array.from(Buffer.from(hash, 'hex')), origin), { ok: true });

	const saved = await commitRevision(db, secret, { pageId: 1, body, editedBy: 1, note, expectedLatestId: 0 }, { credentialId: 'cred-evan', signedAt, ...sig }, origin);
	assert.ok(saved.ok);
	assert.equal(saved.signed, true);
	const log = await commitLog(db, secret, 1);
	assert.equal(log[0].status, 'signed');
	assert.equal(log[0].signer?.label, 'Evan’s iPhone');

	// Someone else can't use Evan's signature, and a signature over different text is rejected.
	const asZahra = await commitRevision(db, secret, { pageId: 1, body: 'x', editedBy: 2, note, expectedLatestId: saved.id }, { credentialId: 'cred-evan', signedAt, ...sig }, origin);
	assert.deepEqual(asZahra, { ok: false, reason: 'signature' });
	const replay = await commitRevision(db, secret, { pageId: 1, body: 'Dues are $0.', editedBy: 1, note, expectedLatestId: saved.id }, { credentialId: 'cred-evan', signedAt, ...sig }, origin);
	assert.deepEqual(replay, { ok: false, reason: 'signature' });

	// Signed on a look-alike site, or without Face ID / PIN: rejected.
	const phish = await deviceSign(pair.privateKey, hash, 'https://hub-agenticaiuw.evil.com');
	assert.equal((await verifyAssertion({ public_key: b64url(spki), alg: -7 }, phish, Uint8Array.from(Buffer.from(hash, 'hex')), origin)).ok, false);
	const noUv = await deviceSign(pair.privateKey, hash, origin, 0x01);
	assert.equal((await verifyAssertion({ public_key: b64url(spki), alg: -7 }, noUv, Uint8Array.from(Buffer.from(hash, 'hex')), origin)).ok, false);

	// Old signatures expire.
	const old = new Date(Date.now() - 11 * 60_000).toISOString();
	const expired = await commitRevision(db, secret, { pageId: 1, body: 'y', editedBy: 1, note, expectedLatestId: saved.id }, { credentialId: 'cred-evan', signedAt: old, ...sig }, origin);
	assert.deepEqual(expired, { ok: false, reason: 'expired' });

	// Editing a signed commit in the database afterwards breaks it, even if the Hub's own HMAC were redone.
	sql.exec(`UPDATE kb_revisions SET body = 'Dues are $0.' WHERE id = ${saved.id}`);
	assert.equal((await commitLog(db, secret, 1))[0].status, 'invalid');
});
