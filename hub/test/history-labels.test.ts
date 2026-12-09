import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRawSummary, labelFor } from '../src/lib/server/history.ts';

test('a summary already in words is left alone', () => {
	assert.equal(labelFor('Edited OpenAI'), null);
	assert.equal(isRawSummary('Edited OpenAI'), false);
	assert.equal(isRawSummary('POST /tasks/259/status'), true);
});

test('task records say what was done and point at the task', () => {
	assert.deepEqual(labelFor('POST /tasks/259/status', { status: 'done', back: '/', also: '276' }), { text: 'Marked done', of: { type: 'task', id: '259' } });
	assert.equal(labelFor('POST /tasks/259/status', { status: 'open' })?.text, 'Marked not done');
	assert.equal(labelFor('POST /tasks/259/status', { status: 'dropped' })?.text, 'Dropped a task');
	assert.deepEqual(labelFor('POST /tasks', { title: 'Book the room', due_date: '2026-12-10' }), { text: 'Created a task', name: 'Book the room' });
	assert.deepEqual(labelFor('POST /tasks/7/comment', { body: '  on it \n now ' }), { text: 'Commented on a task', of: { type: 'task', id: '7' }, detail: 'on it now' });
	assert.equal(labelFor('POST /tasks/bulk', { op: 'done' })?.text, 'Marked several tasks done');
	// The phone app's route reads the same.
	assert.deepEqual(labelFor('POST /api/app/tasks/259/status', { status: 'done' }), { text: 'Marked done', of: { type: 'task', id: '259' } });
});

test('meeting, team and email records', () => {
	assert.deepEqual(labelFor('POST /meetings/29/agenda', { agenda: '- [ ] x' }), { text: 'Edited the agenda', of: { type: 'meeting', id: '29' } });
	assert.deepEqual(labelFor('POST /meetings/29/delete', { reason: 'Room is booked' }), { text: 'Cancelled a meeting', of: { type: 'meeting', id: '29' }, detail: 'Room is booked' });
	assert.equal(labelFor('POST /meetings/29/files/4/remove')?.text, 'Removed a file from a meeting');
	assert.deepEqual(labelFor('POST /teams/3/members/24/remove'), { text: 'Removed a member', of: { type: 'team', id: '3' }, about: { type: 'person', id: '24' } });
	assert.deepEqual(labelFor('POST /teams/3/board', { title: 'Fix the server' }), { text: 'Created a team task', name: 'Fix the server', about: { type: 'team', id: '3' } });
	assert.deepEqual(labelFor('POST /email/283?/done'), { text: 'Marked an email done', of: { type: 'email', id: '283' } });
	assert.deepEqual(labelFor('POST /email/new?/send', { subject: 'Hello' }), { text: 'Sent an email', name: 'Hello' });
	assert.equal(labelFor('POST /board-tasks/2fa8301f-5de9-466d-8b12-cb7d5b1fa143/move', { status: 'done' })?.text, 'Marked a team task done');
});

test('nothing is ever shown as a raw request', () => {
	const paths = ['/settings?/profile', '/availability', '/connect?/token', '/photos', '/files/upload', '/forms/club-needs?/submit', '/people/24', '/people?/publicFields', '/site/posts?/add', '/somewhere/new'];
	for (const p of paths) {
		const label = labelFor(`POST ${p}`);
		assert.ok(label, p);
		assert.doesNotMatch(label.text, /POST|\//, p);
	}
	assert.deepEqual(labelFor('POST /somewhere/new'), { text: 'Made a change', detail: '/somewhere/new' });
});
