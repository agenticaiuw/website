import assert from 'node:assert/strict';
import { test } from 'node:test';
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
