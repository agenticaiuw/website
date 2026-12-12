-- Full Discord server channels & messages mirror (backfilled + live-streamed by Badger Bot).
CREATE TABLE IF NOT EXISTS discord_channels (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	type INTEGER NOT NULL DEFAULT 0,
	parent_id TEXT NOT NULL DEFAULT '',
	category_name TEXT NOT NULL DEFAULT '',
	topic TEXT NOT NULL DEFAULT '',
	position INTEGER NOT NULL DEFAULT 0,
	is_private INTEGER NOT NULL DEFAULT 0,
	synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS discord_messages (
	id TEXT PRIMARY KEY,
	channel_id TEXT NOT NULL,
	author_id TEXT NOT NULL,
	author_name TEXT NOT NULL,
	author_username TEXT NOT NULL DEFAULT '',
	author_bot INTEGER NOT NULL DEFAULT 0,
	member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
	content TEXT NOT NULL DEFAULT '',
	attachments_json TEXT NOT NULL DEFAULT '[]',
	embeds_json TEXT NOT NULL DEFAULT '[]',
	reply_to_id TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	edited_at TEXT NOT NULL DEFAULT '',
	deleted_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_discord_messages_channel_time ON discord_messages(channel_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_discord_messages_created ON discord_messages(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_discord_messages_member ON discord_messages(member_id, created_at DESC);

-- Full agenticaiuw GitHub organization repos, commits, and mirrored source/doc files.
CREATE TABLE IF NOT EXISTS github_repos (
	full_name TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	default_branch TEXT NOT NULL DEFAULT 'main',
	language TEXT NOT NULL DEFAULT '',
	html_url TEXT NOT NULL,
	private INTEGER NOT NULL DEFAULT 0,
	archived INTEGER NOT NULL DEFAULT 0,
	stargazers_count INTEGER NOT NULL DEFAULT 0,
	open_issues_count INTEGER NOT NULL DEFAULT 0,
	head_sha TEXT NOT NULL DEFAULT '',
	readme TEXT NOT NULL DEFAULT '',
	pushed_at TEXT NOT NULL DEFAULT '',
	synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS github_commits (
	repo TEXT NOT NULL,
	sha TEXT NOT NULL,
	message TEXT NOT NULL,
	author_name TEXT NOT NULL DEFAULT '',
	author_login TEXT NOT NULL DEFAULT '',
	member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
	html_url TEXT NOT NULL,
	committed_at TEXT NOT NULL,
	PRIMARY KEY (repo, sha)
);
CREATE INDEX IF NOT EXISTS idx_github_commits_repo_time ON github_commits(repo, committed_at DESC);
CREATE INDEX IF NOT EXISTS idx_github_commits_member ON github_commits(member_id, committed_at DESC);

CREATE TABLE IF NOT EXISTS github_files (
	repo TEXT NOT NULL,
	path TEXT NOT NULL,
	sha TEXT NOT NULL DEFAULT '',
	size INTEGER NOT NULL DEFAULT 0,
	r2_key TEXT NOT NULL DEFAULT '',
	snippet TEXT NOT NULL DEFAULT '',
	synced_at TEXT NOT NULL,
	PRIMARY KEY (repo, path)
);
CREATE INDEX IF NOT EXISTS idx_github_files_repo ON github_files(repo, path);
