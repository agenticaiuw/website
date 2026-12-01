-- Per-person signing keys (WebAuthn passkeys: Face ID, Touch ID, Windows Hello, phone).
-- The private key never leaves the member's device; the Hub only ever sees the public key,
-- so it can check a member's signature but can't make one.
CREATE TABLE member_passkeys (
	id TEXT PRIMARY KEY,                 -- credential id, base64url
	member_id INTEGER NOT NULL REFERENCES members(id),
	public_key TEXT NOT NULL,            -- SubjectPublicKeyInfo, base64url
	alg INTEGER NOT NULL,                -- COSE algorithm: -7 ES256, -8 EdDSA, -257 RS256
	label TEXT NOT NULL DEFAULT '',
	fingerprint TEXT NOT NULL,           -- first 16 hex chars of SHA-256(public key)
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	revoked_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX member_passkeys_member ON member_passkeys(member_id);

CREATE TABLE passkey_challenges (
	challenge TEXT PRIMARY KEY,
	member_id INTEGER NOT NULL REFERENCES members(id),
	expires_at TEXT NOT NULL
);

-- The member's own signature over each commit hash, kept so anyone can re-check it later.
ALTER TABLE kb_revisions ADD COLUMN signer_key TEXT NOT NULL DEFAULT '';
ALTER TABLE kb_revisions ADD COLUMN signer_auth_data TEXT NOT NULL DEFAULT '';
ALTER TABLE kb_revisions ADD COLUMN signer_client_data TEXT NOT NULL DEFAULT '';
ALTER TABLE kb_revisions ADD COLUMN signer_signature TEXT NOT NULL DEFAULT '';

ALTER TABLE kb_structure_revisions ADD COLUMN signer_key TEXT NOT NULL DEFAULT '';
ALTER TABLE kb_structure_revisions ADD COLUMN signer_auth_data TEXT NOT NULL DEFAULT '';
ALTER TABLE kb_structure_revisions ADD COLUMN signer_client_data TEXT NOT NULL DEFAULT '';
ALTER TABLE kb_structure_revisions ADD COLUMN signer_signature TEXT NOT NULL DEFAULT '';
