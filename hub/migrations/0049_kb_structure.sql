-- Signed JSON structure configuration for the Knowledge Base (layer terminology,
-- section order & descriptions, block titles/order, and field label overrides).
CREATE TABLE IF NOT EXISTS kb_structure_revisions (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	body TEXT NOT NULL,
	edited_by INTEGER REFERENCES members(id),
	edited_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	note TEXT NOT NULL DEFAULT '',
	commit_hash TEXT NOT NULL DEFAULT '',
	parent_hash TEXT NOT NULL DEFAULT '',
	signature TEXT NOT NULL DEFAULT ''
);

ALTER TABLE kb_website_fields ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;
