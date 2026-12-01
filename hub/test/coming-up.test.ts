import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { clubNow, meetingTiming, notOver } from '../src/lib/server/meeting-content.ts';

const zone = 'America/Chicago';
// Central is UTC−6 in late November.
const at = (day: string, central: string) => new Date(`${day}T${central}:00-06:00`);

const meetings = [
	{ id: 1, date: '2026-11-29', time: '14:00', end_time: '16:00' }, // yesterday
	{ id: 2, date: '2026-11-30', time: '14:00', end_time: '15:00' }, // today, with an end
	{ id: 3, date: '2026-11-30', time: '18:00', end_time: '19:00' },
	{ id: 4, date: '2026-11-30', time: '', end_time: '' }, // today, no time at all
	{ id: 5, date: '2026-11-30', time: '20:00', end_time: '' }, // today, a start and no end
	{ id: 6, date: '2026-12-01', time: '09:00', end_time: '10:00' } // tomorrow
];

function comingUp(now: Date) {
	const sql = new DatabaseSync(':memory:');
	sql.exec('CREATE TABLE meetings (id INTEGER PRIMARY KEY, date TEXT NOT NULL, time TEXT NOT NULL, end_time TEXT NOT NULL)');
	const insert = sql.prepare('INSERT INTO meetings (id, date, time, end_time) VALUES (?, ?, ?, ?)');
	for (const m of meetings) insert.run(m.id, m.date, m.time, m.end_time);
	const { date, time } = clubNow(zone, now);
	return sql
		.prepare(`SELECT id FROM meetings m WHERE ${notOver('m', '?1', '?2')} ORDER BY id`)
		.all(date, time)
		.map((r) => r.id);
}

test('a meeting stops being listed as coming up when it ends, not at midnight', () => {
	assert.deepEqual(comingUp(at('2026-11-30', '13:00')), [2, 3, 4, 5, 6]);
	// Still on at 2:59 PM; over at 3:00 PM.
	assert.deepEqual(comingUp(at('2026-11-30', '14:59')), [2, 3, 4, 5, 6]);
	assert.deepEqual(comingUp(at('2026-11-30', '15:00')), [3, 4, 5, 6]);
	// 10:50 PM: both timed meetings are over. The two with no end time stay for the rest of the day.
	assert.deepEqual(comingUp(at('2026-11-30', '22:50')), [4, 5, 6]);
	assert.deepEqual(comingUp(at('2026-12-01', '00:05')), [6]);
});

test('the list rule and meetingTiming agree on when a meeting is over', () => {
	for (const clock of ['00:00', '13:59', '14:00', '15:00', '18:30', '19:00', '23:59']) {
		for (const day of ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']) {
			const now = at(day, clock);
			const listed = new Set(comingUp(now));
			for (const m of meetings) assert.equal(listed.has(m.id), !meetingTiming(m, zone, now).ended, `${day} ${clock}, meeting ${m.id}`);
		}
	}
});
