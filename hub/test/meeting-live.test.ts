import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { cleanItemTitle, extractAgendaTimeboxes, extractItemTimeboxMinutes, formatCountdown, roundToNoteHtml } from '../src/lib/agenda-timeboxes.ts';
import { sanitizeDocHtml } from '../src/lib/doc-html.ts';
import {
	adjustMeetingTimer,
	clearMeetingTimer,
	closeMeetingRound,
	createEmbeddedAsk,
	getMeetingLiveSnapshot,
	pauseMeetingTimer,
	resumeMeetingTimer,
	revealMeetingRound,
	startMeetingRound,
	startMeetingTimer,
	submitRoundEntry,
	toggleRoundEntryUpvote
} from '../src/lib/server/meeting-live.ts';

function setupDb() {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`
		CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
		CREATE TABLE meetings (id INTEGER PRIMARY KEY, title TEXT NOT NULL);
		INSERT INTO members (id, name) VALUES (1, 'Evan'), (2, 'Arun'), (3, 'Yuliia');
		INSERT INTO meetings (id, title) VALUES (86, 'All-Lead Meeting');
	`);
	sql.exec(readFileSync('migrations/0090_meeting_live.sql', 'utf8'));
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
		},
		async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
			const res = [];
			for (const s of stmts) res.push(await s.run());
			return res;
		}
	};
	return db as unknown as D1Database;
}

test('extractAgendaTimeboxes parses optional [Xm] and (~X min) markers and returns empty when omitted', () => {
	assert.deepEqual(extractAgendaTimeboxes('<p>Plain meeting with no timing</p>'), []);
	const html = `
		<ul data-type="taskList">
			<li data-type="taskItem"><div><p>[6m] <strong>Updates to the Hub</strong></p></div></li>
			<li data-type="taskItem"><div><p>Git / PR workflow (14 min) [AI-suggested timebox]</p></div></li>
			<li data-type="taskItem"><div><p>Winter Break Plans (~4m)</p></div></li>
			<li data-type="taskItem"><div><p><em>[Added by AI: [7m] Closing commitments]</em></p></div></li>
		</ul>
	`;
	assert.deepEqual(extractAgendaTimeboxes(html), [
		{ id: 'tb-1', minutes: 6, label: 'Updates to the Hub' },
		{ id: 'tb-2', minutes: 14, label: 'Git / PR workflow' },
		{ id: 'tb-3', minutes: 4, label: 'Winter Break Plans' },
		{ id: 'tb-4', minutes: 7, label: 'Closing commitments' }
	]);
	assert.equal(formatCountdown(125), '02:05');
	assert.equal(formatCountdown(0), '00:00');
	assert.equal(extractItemTimeboxMinutes('Updates to the Hub [Added by AI: [4m] walkthrough]'), 4);
	assert.equal(extractItemTimeboxMinutes('Plain item with no time'), null);
	assert.equal(cleanItemTitle('[Added by AI: [7m] Closing commitments]'), 'Closing commitments');
	assert.equal(cleanItemTitle('Updates to the Hub: Email, Knowledge base'), 'Updates to the Hub: Email, Knowledge base');
});

test('shared countdown timer starts, pauses, resumes, adds time, and clears cleanly', async () => {
	const db = setupDb();
	const t0 = Date.parse('2026-12-06T22:00:00.000Z');
	await startMeetingTimer(db, 86, 300, 'Git / PR workflow', t0);
	let snap = await getMeetingLiveSnapshot(db, 86, 1, true, t0 + 30_000);
	assert.equal(snap.timer.running, true);
	assert.equal(snap.timer.remainingSec, 270);
	assert.equal(snap.timer.label, 'Git / PR workflow');

	await pauseMeetingTimer(db, 86, t0 + 30_000);
	snap = await getMeetingLiveSnapshot(db, 86, 1, true, t0 + 90_000);
	assert.equal(snap.timer.running, false);
	assert.equal(snap.timer.remainingSec, 270);

	await adjustMeetingTimer(db, 86, 60, t0 + 90_000);
	snap = await getMeetingLiveSnapshot(db, 86, 1, true, t0 + 90_000);
	assert.equal(snap.timer.remainingSec, 330);

	await resumeMeetingTimer(db, 86, t0 + 90_000);
	snap = await getMeetingLiveSnapshot(db, 86, 1, true, t0 + 100_000);
	assert.equal(snap.timer.running, true);
	assert.equal(snap.timer.remainingSec, 320);

	await clearMeetingTimer(db, 86);
	snap = await getMeetingLiveSnapshot(db, 86, 1, true, t0 + 100_000);
	assert.equal(snap.timer.durationSec, 0);
	assert.equal(snap.timer.running, false);
});

test('thumb vote stays strictly blind until revealed, then sorts concerns first and formats note HTML', async () => {
	const db = setupDb();
	const t0 = Date.parse('2026-12-06T22:10:00.000Z');
	const roundId = await startMeetingRound(db, 86, 1, 'vote', 'Sunday weekly team-goal post?', 120, t0);
	await assert.rejects(() => submitRoundEntry(db, 86, roundId, 1, 'up', ''), /reasoning/i);
	await submitRoundEntry(db, 86, roundId, 1, 'up', 'Keeps all teams visible every week');
	await submitRoundEntry(db, 86, roundId, 2, 'down', 'Need a 2-sentence cap');
	await submitRoundEntry(db, 86, roundId, 3, 'sideways', 'Post by 7 PM');

	// Before reveal: attendee sees ONLY submittedCount + their own entry — zero leakage of peers!
	const blind = await getMeetingLiveSnapshot(db, 86, 1, true, t0 + 10_000);
	assert.equal(blind.activeRound?.revealed, false);
	assert.equal(blind.activeRound?.submittedCount, 3);
	assert.equal(blind.activeRound?.entries.length, 0);
	assert.equal(blind.activeRound?.counts, undefined);
	assert.equal(blind.activeRound?.myEntry?.vote, 'up');

	// After reveal: concerns & tweaks appear first!
	await revealMeetingRound(db, 86, roundId);
	const revealed = await getMeetingLiveSnapshot(db, 86, 1, true, t0 + 15_000);
	assert.equal(revealed.activeRound?.revealed, true);
	assert.deepEqual(revealed.activeRound?.counts, { up: 1, sideways: 1, down: 1 });
	assert.deepEqual(
		revealed.activeRound?.entries.map((e) => [e.name, e.vote]),
		[
			['Arun', 'down'],
			['Yuliia', 'sideways'],
			['Evan', 'up']
		]
	);
	const html = roundToNoteHtml(revealed.activeRound!);
	assert.match(html, /1 Support · 1 Refine · 1 Oppose/);
	assert.match(html, /\[Oppose\]/);
	assert.match(html, /Need a 2-sentence cap/);

	await closeMeetingRound(db, 86, roundId);
	const afterClose = await getMeetingLiveSnapshot(db, 86, 1, true, t0 + 20_000);
	assert.equal(afterClose.activeRound, null);
	assert.equal(afterClose.recentRounds.length, 1);
});

test('silent input hides text until reveal and supports upvoting after reveal', async () => {
	const db = setupDb();
	const roundId = await startMeetingRound(db, 86, 1, 'input', 'Top blocker on Hive PRs?');
	await submitRoundEntry(db, 86, roundId, 2, '', 'No branch protection yet');
	await submitRoundEntry(db, 86, roundId, 3, '', 'Unclear who reviews Research PRs');

	let snap = await getMeetingLiveSnapshot(db, 86, 2, false);
	assert.equal(snap.activeRound?.entries.length, 0);
	assert.equal(snap.activeRound?.submittedCount, 2);
	assert.deepEqual(snap.activeRound?.submittedMemberIds, [2, 3]);

	await revealMeetingRound(db, 86, roundId);
	snap = await getMeetingLiveSnapshot(db, 86, 1, true);
	const yuliiaEntry = snap.activeRound!.entries.find((e) => e.name === 'Yuliia')!;
	await toggleRoundEntryUpvote(db, 86, yuliiaEntry.id, 1);
	await toggleRoundEntryUpvote(db, 86, yuliiaEntry.id, 2);

	snap = await getMeetingLiveSnapshot(db, 86, 1, true);
	assert.equal(snap.activeRound!.entries[0].name, 'Yuliia');
	assert.equal(snap.activeRound!.entries[0].upvotes, 2);
	assert.equal(snap.activeRound!.entries[0].iUpvoted, true);
});

test('embedded Ask and Decision blocks survive HTML sanitization and hydrate in roundsById without opening bottom dock', async () => {
	const clean = sanitizeDocHtml('<p>Topic</p><div data-hub-block="ask" data-id="12" onclick="alert(1)"></div><div data-hub-block="decision" data-id="5"></div><div data-hub-block="bad" data-id="9"></div>');
	assert.match(clean, /<div data-hub-block="ask" data-id="12"><\/div>/);
	assert.match(clean, /<div data-hub-block="decision" data-id="5"><\/div>/);
	assert.doesNotMatch(clean, /onclick|data-hub-block="bad"/);

	const db = setupDb();
	const askId = await createEmbeddedAsk(db, 86, 1, 'What should we improve on the Hub?');
	const snap = await getMeetingLiveSnapshot(db, 86, 1, true);
	assert.equal(snap.activeRound, null);
	assert.equal(snap.roundsById?.[askId]?.prompt, 'What should we improve on the Hub?');
});
