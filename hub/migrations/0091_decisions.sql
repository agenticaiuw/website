-- First-class mid-term enforced Decisions with per-person vote records, majority confirmation/overturn, and President ultimate authority.
-- Uses club_decisions / club_decision_votes to leave the legacy archived decisions table untouched.
CREATE TABLE IF NOT EXISTS club_decisions (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	title TEXT NOT NULL,
	rule TEXT NOT NULL DEFAULT '',
	rationale TEXT NOT NULL DEFAULT '',
	scope TEXT NOT NULL DEFAULT 'club',
	team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
	status TEXT NOT NULL DEFAULT 'proposed',
	owner_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
	decided_on TEXT NOT NULL DEFAULT '',
	review_on TEXT NOT NULL DEFAULT '',
	source_meeting_id INTEGER REFERENCES meetings(id) ON DELETE SET NULL,
	source_round_id INTEGER REFERENCES meeting_rounds(id) ON DELETE SET NULL,
	vote_summary TEXT NOT NULL DEFAULT '',
	decided_how TEXT NOT NULL DEFAULT '',
	replaces_id INTEGER REFERENCES club_decisions(id) ON DELETE SET NULL,
	superseded_by INTEGER REFERENCES club_decisions(id) ON DELETE SET NULL,
	kb_slug TEXT NOT NULL DEFAULT '',
	created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
	updated_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS club_decision_votes (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	decision_id INTEGER NOT NULL REFERENCES club_decisions(id) ON DELETE CASCADE,
	member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
	vote TEXT NOT NULL,
	reason TEXT NOT NULL DEFAULT '',
	voted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
	UNIQUE(decision_id, member_id)
);

CREATE INDEX IF NOT EXISTS idx_club_decisions_status_scope ON club_decisions(status, scope, team_id, decided_on DESC);
CREATE INDEX IF NOT EXISTS idx_club_decisions_meeting ON club_decisions(source_meeting_id);
CREATE INDEX IF NOT EXISTS idx_club_decisions_owner ON club_decisions(owner_id);
CREATE INDEX IF NOT EXISTS idx_club_decisions_superseded ON club_decisions(superseded_by);
CREATE INDEX IF NOT EXISTS idx_club_decisions_replaces ON club_decisions(replaces_id);
CREATE INDEX IF NOT EXISTS idx_club_decision_votes_decision ON club_decision_votes(decision_id, vote, voted_at);
