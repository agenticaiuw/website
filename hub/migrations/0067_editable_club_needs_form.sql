-- Make the Club Needs Survey editable by execs and the Business team.
CREATE TABLE IF NOT EXISTS club_needs_form (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	title TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	questions TEXT NOT NULL,
	updated_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
