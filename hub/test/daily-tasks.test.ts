import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyKey, foldDaily } from '../src/lib/tasks.ts';

const task = (id: number, due_date: string, extra: Record<string, unknown> = {}) => ({
	id,
	title: 'Check the server',
	assignee_id: 1,
	team_id: 3,
	repeat_days: 1,
	status: 'open',
	due_date,
	...extra
});

test('a person’s open daily task shows once, on its oldest day, and carries the later days', () => {
	const rows = foldDaily([task(10, '2026-12-01'), task(11, '2026-12-02'), task(12, '2026-12-03')]);
	assert.equal(rows.length, 1);
	assert.equal(rows[0].id, 10);
	assert.deepEqual(rows[0].also, [11, 12]);
});

test('other people’s copies, finished days, weekly and one-off tasks are left alone', () => {
	const rows = foldDaily([
		task(10, '2026-12-01'),
		task(11, '2026-12-02'),
		task(20, '2026-12-01', { assignee_id: 2 }),
		task(30, '2026-11-30', { status: 'done' }),
		task(40, '2026-12-01', { repeat_days: 7 }),
		task(41, '2026-12-08', { repeat_days: 7 }),
		task(50, '2026-12-01', { repeat_days: 0, title: 'Other' })
	]);
	assert.deepEqual(
		rows.map((r) => r.id),
		[10, 20, 30, 40, 41, 50]
	);
	assert.deepEqual(rows[0].also, [11]);
	assert.equal(rows[1].also, undefined);
});

test('the same title on another team is a different daily task', () => {
	assert.notEqual(dailyKey(task(1, '2026-12-01')), dailyKey(task(2, '2026-12-01', { team_id: 4 })));
	assert.equal(foldDaily([task(1, '2026-12-01'), task(2, '2026-12-02', { team_id: 4 })]).length, 2);
});
