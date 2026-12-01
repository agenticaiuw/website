// Personal signing keys for the Knowledge Base, using passkeys (WebAuthn).
//
// A passkey is a key pair made by the member's own phone or laptop (Face ID, Touch ID, Windows
// Hello, a Google/iCloud password manager, or a security key). The private half never leaves that
// device; the Hub only stores the public half. To sign a change the browser asks the device to sign
// the change's commit hash, the member confirms with their face/fingerprint/PIN, and the Hub stores
// that signature next to the commit. Anyone holding the public key can re-check it later, and the
// Hub itself can't produce one, so a "Signed by" badge means that person's device approved it.
// No GitHub (or any other) account is involved.
import { all, first, nowIso, run } from './db.ts';
import { sendMail } from './mail.ts';
import type { Env, Viewer } from '../types.ts';

const enc = new TextEncoder();

export const b64url = (bytes: Uint8Array | ArrayBuffer) => {
	const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	let s = '';
	for (const b of arr) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const fromB64url = (s: string) => {
	const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
	const bin = atob(pad);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
};

export const hexToBytes = (hex: string) => {
	const out = new Uint8Array(hex.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
};

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (data: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** What the browser sends back after the device signs: all three are base64url. */
export type PasskeyProof = { credentialId: string; authenticatorData: string; clientDataJSON: string; signature: string };

export type Passkey = { id: string; member_id: number; public_key: string; alg: number; label: string; fingerprint: string; created_at: string; revoked_at: string };

/** Algorithms we accept, as COSE ids → WebCrypto parameters. */
const ALGS: Record<number, { importParams: AlgorithmIdentifier | EcKeyImportParams | RsaHashedImportParams; verifyParams: AlgorithmIdentifier | EcdsaParams }> = {
	[-7]: { importParams: { name: 'ECDSA', namedCurve: 'P-256' }, verifyParams: { name: 'ECDSA', hash: 'SHA-256' } },
	[-8]: { importParams: { name: 'Ed25519' }, verifyParams: { name: 'Ed25519' } },
	[-257]: { importParams: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, verifyParams: { name: 'RSASSA-PKCS1-v1_5' } }
};

/** WebAuthn ECDSA signatures are DER; WebCrypto wants the two 32-byte numbers side by side. */
export function derToRaw(der: Uint8Array, size = 32) {
	if (der[0] !== 0x30) throw new Error('bad DER');
	let i = der[1] & 0x80 ? 2 + (der[1] & 0x7f) : 2;
	const int = () => {
		if (der[i] !== 0x02) throw new Error('bad DER');
		const len = der[i + 1];
		let v = der.slice(i + 2, i + 2 + len);
		i += 2 + len;
		while (v.length > size && v[0] === 0) v = v.slice(1);
		const out = new Uint8Array(size);
		out.set(v, size - v.length);
		return out;
	};
	const r = int();
	const s = int();
	const raw = new Uint8Array(size * 2);
	raw.set(r, 0);
	raw.set(s, size);
	return raw;
}

const importKey = (spki: Uint8Array, alg: number) => {
	const a = ALGS[alg];
	if (!a) throw new Error('unsupported algorithm');
	return crypto.subtle.importKey('spki', spki as BufferSource, a.importParams, false, ['verify']);
};

export const fingerprintOf = async (spki: Uint8Array) => toHex((await sha256(spki)).buffer as ArrayBuffer).slice(0, 16);

type ClientData = { type?: string; challenge?: string; origin?: string; crossOrigin?: boolean };

/**
 * Checks one device signature: it's over `challenge` (the commit hash), made for this site, with the
 * person present and verified (face/fingerprint/PIN), by the private half of `key`.
 * `origin` is checked when given (at save time); history re-checks skip it so a domain move keeps old badges.
 */
export async function verifyAssertion(key: Pick<Passkey, 'public_key' | 'alg'>, proof: Omit<PasskeyProof, 'credentialId'>, challenge: Uint8Array, origin?: string): Promise<{ ok: boolean; reason?: string }> {
	try {
		const clientBytes = fromB64url(proof.clientDataJSON);
		const client = JSON.parse(new TextDecoder().decode(clientBytes)) as ClientData;
		if (client.type !== 'webauthn.get') return { ok: false, reason: 'type' };
		if (client.challenge !== b64url(challenge)) return { ok: false, reason: 'challenge' };
		if (client.crossOrigin) return { ok: false, reason: 'cross-origin' };
		if (!client.origin) return { ok: false, reason: 'origin' };
		if (origin && client.origin !== origin) return { ok: false, reason: 'origin' };
		const auth = fromB64url(proof.authenticatorData);
		if (auth.length < 37) return { ok: false, reason: 'auth-data' };
		const rpIdHash = await sha256(enc.encode(new URL(client.origin).hostname));
		if (!same(auth.slice(0, 32), rpIdHash)) return { ok: false, reason: 'rp' };
		const flags = auth[32];
		if (!(flags & 0x01) || !(flags & 0x04)) return { ok: false, reason: 'not-verified' };
		const signed = new Uint8Array(auth.length + 32);
		signed.set(auth, 0);
		signed.set(await sha256(clientBytes), auth.length);
		let sig = fromB64url(proof.signature);
		if (key.alg === -7) sig = derToRaw(sig);
		const pub = await importKey(fromB64url(key.public_key), key.alg);
		const ok = await crypto.subtle.verify(ALGS[key.alg].verifyParams, pub, sig, signed);
		return ok ? { ok: true } : { ok: false, reason: 'signature' };
	} catch {
		return { ok: false, reason: 'malformed' };
	}
}

/** Reads the hidden fields a signed form adds (sig_*); null when the change wasn't signed on a device. */
export function readProof(form: Record<string, unknown>): (PasskeyProof & { signedAt: string }) | null {
	const get = (k: string) => (typeof form[k] === 'string' ? (form[k] as string).trim() : '');
	const p = { credentialId: get('sig_cred'), authenticatorData: get('sig_auth'), clientDataJSON: get('sig_client'), signature: get('sig_sig'), signedAt: get('sig_at') };
	return p.credentialId && p.authenticatorData && p.clientDataJSON && p.signature && p.signedAt ? p : null;
}

/** A signing time the Hub handed out in the last 10 minutes (and not from the future). */
export function freshSignedAt(signedAt: string, now = Date.now()) {
	const t = Date.parse(signedAt);
	return Number.isFinite(t) && t <= now + 60_000 && t >= now - 10 * 60_000 && new Date(t).toISOString() === signedAt;
}

export const memberPasskeys = (db: D1Database, memberId: number) =>
	all<Passkey>(db, 'SELECT * FROM member_passkeys WHERE member_id = ? ORDER BY created_at DESC', memberId).catch(() => [] as Passkey[]);

export const passkeyById = (db: D1Database, id: string) => first<Passkey>(db, 'SELECT * FROM member_passkeys WHERE id = ?', id);

/** Checks a commit's device signature against the member's own, still-active passkey. */
export async function verifyCommitProof(db: D1Database, memberId: number, commitHashHex: string, proof: PasskeyProof, origin: string) {
	const key = await passkeyById(db, proof.credentialId);
	if (!key || key.member_id !== memberId || key.revoked_at) return { ok: false, reason: 'key' };
	return verifyAssertion(key, proof, hexToBytes(commitHashHex), origin);
}

// ---------- adding and removing passkeys ----------

export async function registrationOptions(db: D1Database, v: Viewer, url: URL) {
	const challenge = b64url(crypto.getRandomValues(new Uint8Array(32)));
	await run(db, 'DELETE FROM passkey_challenges WHERE expires_at < ?', nowIso());
	await run(db, 'INSERT INTO passkey_challenges (challenge, member_id, expires_at) VALUES (?, ?, ?)', challenge, v.id, new Date(Date.now() + 5 * 60_000).toISOString());
	const existing = (await memberPasskeys(db, v.id)).filter((k) => !k.revoked_at);
	return {
		challenge,
		rp: { id: url.hostname, name: 'The Hub' },
		user: { id: b64url(enc.encode(`member:${v.id}`)), name: v.email, displayName: v.name },
		pubKeyCredParams: Object.keys(ALGS).map((alg) => ({ type: 'public-key', alg: Number(alg) })),
		excludeCredentials: existing.map((k) => ({ type: 'public-key', id: k.id })),
		authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
		attestation: 'none',
		timeout: 120_000
	};
}

export type RegistrationInput = { id: string; clientDataJSON: string; publicKey: string; alg: number; label: string };

/** Saves a new passkey after checking the browser made it for this site, for this sign-in's challenge. */
export async function registerPasskey(env: Env, v: Viewer, url: URL, input: RegistrationInput) {
	const db = env.DB;
	let client: ClientData;
	try {
		client = JSON.parse(new TextDecoder().decode(fromB64url(input.clientDataJSON)));
	} catch {
		return { ok: false as const, reason: 'Malformed passkey response.' };
	}
	if (client.type !== 'webauthn.create' || client.origin !== url.origin || !client.challenge) return { ok: false as const, reason: 'This passkey wasn’t made for this site.' };
	const ch = await first<{ member_id: number; expires_at: string }>(db, 'SELECT member_id, expires_at FROM passkey_challenges WHERE challenge = ?', client.challenge);
	await run(db, 'DELETE FROM passkey_challenges WHERE challenge = ?', client.challenge);
	if (!ch || ch.member_id !== v.id || ch.expires_at < nowIso()) return { ok: false as const, reason: 'That took too long. Try again.' };
	if (!ALGS[input.alg]) return { ok: false as const, reason: 'This device uses a key type the Hub doesn’t support.' };
	const spki = fromB64url(input.publicKey);
	try {
		await importKey(spki, input.alg);
	} catch {
		return { ok: false as const, reason: 'The device sent an unreadable public key.' };
	}
	if (!/^[A-Za-z0-9_-]{16,1024}$/.test(input.id)) return { ok: false as const, reason: 'Malformed credential id.' };
	if (await passkeyById(db, input.id)) return { ok: false as const, reason: 'This passkey is already registered.' };
	const fingerprint = await fingerprintOf(spki);
	const label = (input.label || 'Passkey').trim().slice(0, 60) || 'Passkey';
	await run(db, 'INSERT INTO member_passkeys (id, member_id, public_key, alg, label, fingerprint) VALUES (?, ?, ?, ?, ?, ?)', input.id, v.id, input.publicKey, input.alg, label, fingerprint);
	// A key the member didn't add would let someone sign as them, so they always hear about a new one.
	await sendMail(env, {
		to: { name: v.name, email: v.email },
		kind: 'passkey',
		subject: 'A new signing passkey was added to your Hub account',
		text: `Hi ${v.name},\n\nA passkey named "${label}" (fingerprint ${fingerprint}) was just added to your Hub account. Changes you sign with it show as "Signed by ${v.name}".\n\nIf this wasn't you, remove it at ${env.APP_URL}/people/${v.id}#passkeys and tell an exec.\n`,
		html: `<p>Hi ${escapeHtml(v.name)},</p><p>A passkey named <b>${escapeHtml(label)}</b> (fingerprint <code>${fingerprint}</code>) was just added to your Hub account. Changes you sign with it show as “Signed by ${escapeHtml(v.name)}”.</p><p>If this wasn’t you, <a href="${env.APP_URL}/people/${v.id}#passkeys">remove it</a> and tell an exec.</p>`
	}).catch(() => undefined);
	return { ok: true as const, fingerprint };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Retires a passkey. Changes it already signed stay signed; it just can't sign new ones. */
export async function revokePasskey(db: D1Database, v: Viewer, id: string) {
	const key = await passkeyById(db, id);
	if (!key || (key.member_id !== v.id && v.role !== 'exec') || key.revoked_at) return false;
	await run(db, 'UPDATE member_passkeys SET revoked_at = ? WHERE id = ?', nowIso(), id);
	return true;
}
