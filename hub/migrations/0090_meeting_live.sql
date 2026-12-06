-- Optional live meeting controls: shared countdown timer, blind silent input rounds, and simultaneous thumb voting.
CREATE TABLE IF NOT EXISTS meeting_live_state (
	meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
	timer_label TEXT NOT NULL DEFAULT '',
	timer_duration_sec INTEGER NOT NULL DEFAULT 0,
	timer_ends_at TEXT NOT NULL DEFAULT '',
	timer_remaining_sec INTEGER NOT NULL DEFAULT 0,
	active_round_id INTEGER,
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS meeting_rounds (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
	kind TEXT NOT NULL CHECK (kind IN ('input', 'vote')),
	prompt TEXT NOT NULL,
	revealed INTEGER NOT NULL DEFAULT 0,
	closed INTEGER NOT NULL DEFAULT 0,
	created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_meeting_rounds_meeting ON meeting_rounds(meeting_id, id DESC);

CREATE TABLE IF NOT EXISTS meeting_round_entries (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	round_id INTEGER NOT NULL REFERENCES meeting_rounds(id) ON DELETE CASCADE,
	member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
	vote TEXT NOT NULL DEFAULT '' CHECK (vote IN ('', 'up', 'sideways', 'down')),
	body TEXT NOT NULL DEFAULT '',
	upvoters TEXT NOT NULL DEFAULT '[]',
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	UNIQUE (round_id, member_id)
);

CREATE INDEX IF NOT EXISTS idx_meeting_round_entries_round ON meeting_round_entries(round_id);
