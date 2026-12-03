-- Physical / 1:1 outreach meetings documented per grant or contact.
CREATE TABLE IF NOT EXISTS outreach_meetings (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	outreach_id INTEGER NOT NULL REFERENCES outreach(id) ON DELETE CASCADE,
	meeting_date TEXT NOT NULL DEFAULT '',
	location TEXT NOT NULL DEFAULT '',
	attendees TEXT NOT NULL DEFAULT '',
	summary TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_outreach_meetings_outreach ON outreach_meetings(outreach_id, meeting_date DESC, id DESC);
