-- Multiple contact people per outreach organization / grant / office.
CREATE TABLE IF NOT EXISTS outreach_people (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	outreach_id INTEGER NOT NULL REFERENCES outreach(id) ON DELETE CASCADE,
	name TEXT NOT NULL DEFAULT '',
	role TEXT NOT NULL DEFAULT '',
	email TEXT NOT NULL DEFAULT '',
	notes TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_outreach_people_outreach ON outreach_people(outreach_id, id ASC);
