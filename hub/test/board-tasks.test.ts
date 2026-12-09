import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { boardTasks } from '../src/lib/server/board.ts';
import { canMoveBoardTask, fields } from '../src/lib/server/board-tasks.ts';
import type { Viewer } from '../src/lib/types.ts';

const viewer = (id: number, role: 'exec' | 'member', teams: number[] = []) =>
	({ id, role, teamIds: new Set(teams), leadOf: new Set() }) as unknown as Viewer;

test('canMoveBoardTask allows any team member to move an unassigned team task', () => {
	const exec = viewer(1, 'exec');
	const onTeam = viewer(2, 'member', [5]);
	const outsider = viewer(3, 'member', [6]);

	const unassigned = { team_id: 5, is_mine: 0, is_assigned: 0 };
	const assignedOther = { team_id: 5, is_mine: 0, is_assigned: 1 };
	const assignedMine = { team_id: 5, is_mine: 1, is_assigned: 1 };

	assert.equal(canMoveBoardTask(onTeam, unassigned), true);
	assert.equal(canMoveBoardTask(outsider, unassigned), false);
	assert.equal(canMoveBoardTask(exec, unassigned), true);

	assert.equal(canMoveBoardTask(onTeam, assignedOther), false);
	assert.equal(canMoveBoardTask(onTeam, assignedMine), true);
	assert.equal(canMoveBoardTask(exec, assignedOther), true);
});

test('fields accepts both due (web form) and due_date (MCP)', () => {
	assert.deepEqual(fields({ title: 'Book room', details: 'Check rooms', due: '2026-12-10' }), {
		title: 'Book room',
		details: 'Check rooms',
		due: '2026-12-10'
	});
	assert.deepEqual(fields({ title: 'Book room', details: '', due_date: '2026-12-10' }), {
		title: 'Book room',
		details: '',
		due: '2026-12-10'
	});
});

test('boardTasks filters tasks created and assigned to others for Home Waiting on others', async () => {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`
		CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
		CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'project');
		CREATE TABLE subteams (id INTEGER PRIMARY KEY, name TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE board_tasks (
			id TEXT PRIMARY KEY, team_id INTEGER NOT NULL, created_by INTEGER NOT NULL,
			title TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', due_date TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'open', version INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT '2026-12-06T22:00:00Z'
		);
		CREATE TABLE board_task_people (task_id TEXT NOT NULL, member_id INTEGER NOT NULL);
		CREATE TABLE board_task_subteams (task_id TEXT NOT NULL, subteam_id INTEGER NOT NULL);
		CREATE TABLE board_task_recipients (task_id TEXT NOT NULL, member_id INTEGER NOT NULL);
		INSERT INTO members VALUES (1, 'Evan', 1), (2, 'Anand', 1);
		INSERT INTO teams VALUES (3, 'Cloud', 'project');
		INSERT INTO board_tasks (id, team_id, created_by, title, due_date, status) VALUES
			('t-other', 3, 1, 'Create subteams and assign members', '2026-12-06', 'open'),
			('t-mine', 3, 1, 'Own task', '2026-12-06', 'open'),
			('t-unassigned', 3, 1, 'Unassigned backlog', '2026-12-06', 'open'),
			('t-done', 3, 1, 'Already done', '2026-12-06', 'done');
		INSERT INTO board_task_people VALUES ('t-other', 2), ('t-mine', 1), ('t-done', 2);
		INSERT INTO board_task_recipients VALUES ('t-other', 2), ('t-mine', 1), ('t-done', 2);
	`);
	const db = {
		prepare: (q: string) => ({
			bind: (...args: unknown[]) => ({
				all: async () => ({ results: sql.prepare(q).all(...(args as never[])) }),
				first: async () => sql.prepare(q).get(...(args as never[])) ?? null
			})
		})
	} as unknown as D1Database;

	const waiting = await boardTasks(db, 1, { createdBy: 1, excludeAssignee: 1, assignedOnly: true, status: 'open' });
	assert.deepEqual(
		waiting.map((t) => t.id),
		['t-other']
	);
	assert.equal(waiting[0].responsible_people, 'Anand');
});
