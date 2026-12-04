-- Archived external discussions / chats (CampusGroups, Slack, Discord, Teams, etc.) per outreach org.
CREATE TABLE IF NOT EXISTS outreach_discussions (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	outreach_id INTEGER NOT NULL REFERENCES outreach(id) ON DELETE CASCADE,
	platform TEXT NOT NULL DEFAULT '',
	title TEXT NOT NULL DEFAULT '',
	participants TEXT NOT NULL DEFAULT '',
	started_on TEXT NOT NULL DEFAULT '',
	url TEXT NOT NULL DEFAULT '',
	transcript TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_outreach_discussions_outreach ON outreach_discussions(outreach_id, started_on DESC, id DESC);
