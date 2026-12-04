-- Universal edit history log across the Hub (outreach, meetings, tasks, teams, people, files)
-- with full JSON snapshots before and after every change so accidental edits/deletes can be restored.
CREATE TABLE IF NOT EXISTS edit_history (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	entity_type TEXT NOT NULL,
	entity_id TEXT NOT NULL,
	action TEXT NOT NULL,
	summary TEXT NOT NULL DEFAULT '',
	before_json TEXT NOT NULL DEFAULT '',
	after_json TEXT NOT NULL DEFAULT '',
	editor_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
	editor_name TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_edit_history_entity ON edit_history(entity_type, entity_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_edit_history_recent ON edit_history(id DESC);
