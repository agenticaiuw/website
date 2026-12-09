import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { deletePerson } from '../src/lib/server/teams.ts';

function setupDb() {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`
		PRAGMA foreign_keys = ON;
		CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, role TEXT NOT NULL DEFAULT 'member', is_owner INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
		CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
		CREATE TABLE team_members (team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE, PRIMARY KEY (team_id, member_id));
		CREATE TABLE meetings (id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id), title TEXT NOT NULL, created_by INTEGER REFERENCES members(id));
		CREATE TABLE club_needs_responses (member_id INTEGER PRIMARY KEY REFERENCES members(id), answers TEXT NOT NULL DEFAULT '{}');
		CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT NOT NULL, assignee_id INTEGER NOT NULL REFERENCES members(id), assigned_by INTEGER REFERENCES members(id), club_needs_response INTEGER REFERENCES club_needs_responses(member_id));
		CREATE TABLE task_activity (id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, member_id INTEGER REFERENCES members(id), kind TEXT NOT NULL);
		CREATE TABLE board_tasks (id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id), title TEXT NOT NULL, created_by INTEGER NOT NULL REFERENCES members(id));
		CREATE TABLE board_task_assignees (board_task_id INTEGER NOT NULL REFERENCES board_tasks(id) ON DELETE CASCADE, member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE, PRIMARY KEY (board_task_id, member_id));
		CREATE TABLE board_task_reminders (id INTEGER PRIMARY KEY, board_task_id INTEGER NOT NULL REFERENCES board_tasks(id) ON DELETE CASCADE, member_id INTEGER NOT NULL REFERENCES members(id));
		CREATE TABLE board_task_activity (id INTEGER PRIMARY KEY, board_task_id INTEGER NOT NULL REFERENCES board_tasks(id) ON DELETE CASCADE, member_id INTEGER NOT NULL REFERENCES members(id), kind TEXT NOT NULL);
		CREATE TABLE forms (id INTEGER PRIMARY KEY, meeting_id INTEGER NOT NULL REFERENCES meetings(id), created_by INTEGER REFERENCES members(id));
		CREATE TABLE member_passkeys (id TEXT PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id), public_key TEXT NOT NULL);
		CREATE TABLE passkey_challenges (challenge TEXT PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id));
		CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE);

		INSERT INTO members (id, name, email, role, is_owner) VALUES (1, 'Evan', 'evan@wisc.edu', 'exec', 1), (2, 'Test User', 'test@wisc.edu', 'member', 0);
		INSERT INTO teams (id, name) VALUES (1, 'Hardware');
		INSERT INTO team_members (team_id, member_id) VALUES (1, 1), (1, 2);
		INSERT INTO meetings (id, team_id, title, created_by) VALUES (1, 1, 'Weekly', 2);
		INSERT INTO club_needs_responses (member_id, answers) VALUES (2, '{"q":1}');
		INSERT INTO tasks (id, title, assignee_id, assigned_by, club_needs_response) VALUES (1, 'Assigned to test', 2, 1, 2), (2, 'Assigned by test', 1, 2, NULL);
		INSERT INTO task_activity (id, task_id, member_id, kind) VALUES (1, 2, 2, 'comment');
		INSERT INTO board_tasks (id, team_id, title, created_by) VALUES (1, 1, 'Team card', 2);
		INSERT INTO board_task_assignees (board_task_id, member_id) VALUES (1, 2);
		INSERT INTO board_task_reminders (id, board_task_id, member_id) VALUES (1, 1, 2);
		INSERT INTO board_task_activity (id, board_task_id, member_id, kind) VALUES (1, 1, 2, 'created');
		INSERT INTO forms (id, meeting_id, created_by) VALUES (1, 1, 2);
		INSERT INTO member_passkeys (id, member_id, public_key) VALUES ('pk1', 2, 'pub');
		INSERT INTO passkey_challenges (challenge, member_id) VALUES ('ch1', 2);
		INSERT INTO sessions (token_hash, member_id) VALUES ('tok', 2);
	`);
	const db = {
		prepare(query: string) {
			let args: unknown[] = [];
			const stmt = {
				bind(...v: unknown[]) {
					args = v;
					return stmt;
				},
				async first<T>() {
					return (sql.prepare(query).get(...(args as never[])) as T | undefined) ?? null;
				},
				async all<T>() {
					return { results: sql.prepare(query).all(...(args as never[])) as T[] };
				},
				async run() {
					const info = sql.prepare(query).run(...(args as never[]));
					return { meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
				}
			};
			return stmt;
		}
	};
	return { sql, db: db as unknown as D1Database };
}

test('deletePerson removes member and all non-cascading FKs cleanly while preserving team board cards and never deleting site owner', async () => {
	const { sql, db } = setupDb();

	await deletePerson(db, 2, 1);

	assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM members WHERE id = 2').get()?.n, 0);
	assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM sessions WHERE member_id = 2').get()?.n, 0);
	assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM tasks WHERE id = 1').get()?.n, 0, 'Tasks assigned to removed person are deleted');
	assert.equal(sql.prepare('SELECT assigned_by FROM tasks WHERE id = 2').get()?.assigned_by, null, 'Other peoples tasks keep intact with assigned_by NULL');
	assert.equal(sql.prepare('SELECT created_by FROM board_tasks WHERE id = 1').get()?.created_by, 1, 'Team board card preserved and reassigned to acting exec');
	assert.equal(sql.prepare('SELECT created_by FROM meetings WHERE id = 1').get()?.created_by, null, 'Meetings preserved');

	// Site owner cannot be deleted even if called directly.
	await deletePerson(db, 1, 1);
	assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM members WHERE id = 1').get()?.n, 1);
});
