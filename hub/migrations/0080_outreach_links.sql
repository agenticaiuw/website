-- Linked emails and files attached directly to a grant/contact (outreach row),
-- so users don't have to paste raw links into Notes.
CREATE TABLE IF NOT EXISTS outreach_links (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	outreach_id INTEGER NOT NULL REFERENCES outreach(id) ON DELETE CASCADE,
	kind TEXT NOT NULL CHECK (kind IN ('email', 'file')),
	ref_id TEXT NOT NULL,
	label TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	UNIQUE(outreach_id, kind, ref_id)
);

CREATE INDEX IF NOT EXISTS idx_outreach_links_outreach ON outreach_links(outreach_id, kind);
