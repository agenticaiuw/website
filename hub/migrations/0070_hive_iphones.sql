-- Club members' iPhones registered for Hive Phone (Apple Development provisioning via phone.yml).
-- Only the SHA-256 listing hash (matching phone.json's devices[]) is kept; raw UDIDs are passed straight to GitHub Actions and never stored.
CREATE TABLE IF NOT EXISTS hive_iphones (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
	udid_hash TEXT NOT NULL UNIQUE,
	device_name TEXT NOT NULL DEFAULT '',
	product TEXT NOT NULL DEFAULT '',
	ios_version TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT 'building' CHECK (status IN ('building', 'ready', 'failed')),
	error TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS hive_iphones_member_idx ON hive_iphones(member_id);
