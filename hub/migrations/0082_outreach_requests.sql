-- Separate funding requests / grants / tracks under a single outreach contact or office
-- (e.g. one office approving a $500 small fund while denying a $3,000 large events fund).
CREATE TABLE IF NOT EXISTS outreach_requests (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	outreach_id INTEGER NOT NULL REFERENCES outreach(id) ON DELETE CASCADE,
	title TEXT NOT NULL DEFAULT '',
	amount TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT '',
	notes TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_outreach_requests_outreach ON outreach_requests(outreach_id, id DESC);
