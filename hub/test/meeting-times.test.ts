import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { nextTeamMeetings } from '../src/lib/server/meeting-times.ts';

const zone = 'America/Chicago';
const WEH = 'Wisconsin Entrepreneurship Hub 2nd floor (1403 University Ave)';
// Central is UTC−6 in December.
const at = (day: string, central: string) => new Date(`${day}T${central}:00-06:00`);

function hub() {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`CREATE TABLE meetings (id INTEGER PRIMARY KEY, team_id INTEGER, kind TEXT, series_id INTEGER, date TEXT, time TEXT, end_time TEXT, location TEXT);
		CREATE TABLE meeting_teams (meeting_id INTEGER, team_id INTEGER);`);
	const add = sql.prepare('INSERT INTO meetings (id, team_id, kind, series_id, date, time, end_time, location) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
	// Hardware (2): 3–4 PM most Sundays, a 12–4 working session on Dec 6.
	add.run(1, 2, 'meeting', 24, '2026-11-22', '15:00', '16:00', WEH);
	add.run(2, 2, 'meeting', 24, '2026-12-06', '12:00', '16:00', WEH);
	add.run(3, 2, 'meeting', 24, '2026-12-13', '15:00', '16:00', WEH);
	// Business (8): a private call on Dec 4 that doesn't repeat, then its weekly meeting.
	add.run(4, 8, 'meeting', null, '2026-12-04', '14:00', '15:00', 'Morgridge 2516');
	add.run(5, 8, 'meeting', 57, '2026-12-06', '14:00', '15:00', '');
	// Automation (9): a repeating meeting with no time set, and nothing else.
	add.run(6, 9, 'meeting', 110, '2026-12-07', '', '', 'Morgridge 2556');
	// A joint meeting of Cloud (3) and Research (6), stored under Cloud.
	add.run(7, 3, 'meeting', 30, '2026-12-06', '13:00', '15:00', WEH);
	sql.exec('INSERT INTO meeting_teams VALUES (7, 3), (7, 6)');
	// Research's own meeting last week only: nothing of its own coming.
	add.run(8, 6, 'meeting', 51, '2026-11-22', '15:00', '16:00', WEH);
	const db = {
		prepare: (q: string) => {
			let params: unknown[] = [];
			const stmt = { bind: (...p: unknown[]) => ((params = p), stmt), all: async () => ({ results: sql.prepare(q).all(...(params as never[])) }) };
			return stmt;
		}
	} as unknown as D1Database;
	return (now: Date) => nextTeamMeetings(db, zone, now);
}

test('each team gets its next repeating meeting, dated, so one unusual Sunday never reads as every Sunday', async () => {
	const next = await hub()(at('2026-12-03', '22:00'));
	assert.equal(next.get(2), `Sun, Dec 6, 12:00–4:00 PM · ${WEH}`);
	// The private one-off call is skipped; no location means no trailing dot.
	assert.equal(next.get(8), 'Sun, Dec 6, 2:00–3:00 PM');
	// A joint meeting counts for both of its teams.
	assert.equal(next.get(3), `Sun, Dec 6, 1:00–3:00 PM · ${WEH}`);
	assert.equal(next.get(6), `Sun, Dec 6, 1:00–3:00 PM · ${WEH}`);
	// No time set, so nothing to show.
	assert.equal(next.has(9), false);
});

test('a meeting gives way to the one after it when it ends, and a team with nothing coming has no line', async () => {
	const next = hub();
	assert.equal((await next(at('2026-12-06', '15:59'))).get(2), `Sun, Dec 6, 12:00–4:00 PM · ${WEH}`);
	assert.equal((await next(at('2026-12-06', '16:00'))).get(2), `Sun, Dec 13, 3:00–4:00 PM · ${WEH}`);
	assert.equal((await next(at('2026-12-13', '16:00'))).has(2), false);
});
