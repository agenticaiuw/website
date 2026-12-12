-- Announcements stored in D1 (single source of truth), optionally mirrored to Discord via webhook.
CREATE TABLE IF NOT EXISTS announcements (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	title TEXT NOT NULL,
	body TEXT NOT NULL,
	team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
	author_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
	pinned INTEGER NOT NULL DEFAULT 0,
	discord_posted_at TEXT NOT NULL DEFAULT '',
	discord_target TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_announcements_created ON announcements(pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_announcements_team ON announcements(team_id, created_at DESC);

-- Scoped discussion comments on Decisions, Knowledge Base docs, and Announcements.
CREATE TABLE IF NOT EXISTS hub_comments (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	entity_type TEXT NOT NULL CHECK (entity_type IN ('decision', 'kb', 'announcement')),
	entity_id TEXT NOT NULL,
	member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
	body TEXT NOT NULL,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
	deleted_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_hub_comments_entity ON hub_comments(entity_type, entity_id, id);

-- Lightweight GitHub PR & Issue cache synced via webhook + periodic pull.
CREATE TABLE IF NOT EXISTS github_items (
	repo TEXT NOT NULL,
	number INTEGER NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('pr', 'issue')),
	title TEXT NOT NULL,
	state TEXT NOT NULL,
	draft INTEGER NOT NULL DEFAULT 0,
	merged_at TEXT NOT NULL DEFAULT '',
	author_login TEXT NOT NULL DEFAULT '',
	member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
	html_url TEXT NOT NULL,
	labels_json TEXT NOT NULL DEFAULT '[]',
	body_snippet TEXT NOT NULL DEFAULT '',
	updated_at TEXT NOT NULL,
	synced_at TEXT NOT NULL,
	PRIMARY KEY (repo, number)
);
CREATE INDEX IF NOT EXISTS idx_github_items_updated ON github_items(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_github_items_member ON github_items(member_id, updated_at DESC);
