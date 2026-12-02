-- Organize team files into folders (e.g. "Photos" on Exec Board).
ALTER TABLE club_files ADD COLUMN folder TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS team_file_folders (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	UNIQUE(team_id, name)
);

CREATE INDEX IF NOT EXISTS team_file_folders_team_idx ON team_file_folders(team_id);

-- Pre-create the Photos folder on the Exec Board team page.
INSERT OR IGNORE INTO team_file_folders (team_id, name)
SELECT id, 'Photos' FROM teams WHERE kind = 'exec' AND archived = 0;
