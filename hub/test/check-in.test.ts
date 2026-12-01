import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mayCheckIn } from '../src/lib/server/meeting-content.ts';

const zone = 'America/Chicago';
// A Sunday 2–4 PM meeting; Central is UTC−6 in late November.
const meeting = { kind: 'meeting', date: '2026-11-29', time: '14:00', end_time: '16:00' } as const;
const at = (central: string) => new Date(`2026-11-29T${central}:00-06:00`);
const unmarked = { status: null, self_report: null };

test('check-in is open only while the meeting is on', () => {
	assert.equal(mayCheckIn(meeting, zone, unmarked, at('13:59')), false);
	assert.equal(mayCheckIn(meeting, zone, unmarked, at('14:00')), true);
	assert.equal(mayCheckIn(meeting, zone, unmarked, at('15:59')), true);
	assert.equal(mayCheckIn(meeting, zone, unmarked, at('16:00')), false);
	// With no end time it stays open for the rest of the day.
	assert.equal(mayCheckIn({ ...meeting, end_time: '' }, zone, unmarked, at('23:30')), true);
	assert.equal(mayCheckIn({ ...meeting, end_time: '' }, zone, unmarked, new Date('2026-11-30T09:00:00-06:00')), false);
});

test('check-in is for people on the meeting, and for anyone at a club event', () => {
	assert.equal(mayCheckIn(meeting, zone, null, at('15:00')), false);
	assert.equal(mayCheckIn(meeting, zone, undefined, at('15:00')), false);
	assert.equal(mayCheckIn({ ...meeting, kind: 'event' }, zone, null, at('15:00')), true);
});

test('someone can change their own check-in, but not what an exec marked', () => {
	assert.equal(mayCheckIn(meeting, zone, { status: 'late', self_report: 1 }, at('15:00')), true);
	assert.equal(mayCheckIn(meeting, zone, { status: 'present', self_report: 0 }, at('15:00')), false);
	assert.equal(mayCheckIn(meeting, zone, { status: 'absent', self_report: null }, at('15:00')), false);
	assert.equal(mayCheckIn({ ...meeting, kind: 'event' }, zone, { status: 'present', self_report: 0 }, at('15:00')), false);
});
