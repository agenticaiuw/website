import { all, first, run } from './db.ts';
import type { LiveRoundEntry, LiveRoundState, LiveTimerState, LiveVoteChoice, MeetingLiveSnapshot } from '../agenda-timeboxes.ts';

type StateRow = {
	meeting_id: number;
	timer_label: string;
	timer_duration_sec: number;
	timer_ends_at: string;
	timer_remaining_sec: number;
	active_round_id: number | null;
	updated_at: string;
};

type RoundRow = {
	id: number;
	meeting_id: number;
	kind: 'input' | 'vote';
	prompt: string;
	revealed: number;
	closed: number;
	created_by: number | null;
	created_at: string;
};

type EntryRow = {
	id: number;
	round_id: number;
	member_id: number;
	name: string;
	vote: LiveVoteChoice;
	body: string;
	upvoters: string;
	updated_at: string;
};

function parseUpvoters(raw: string): number[] {
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter((x): x is number => Number.isInteger(x) && x > 0) : [];
	} catch {
		return [];
	}
}

export function computeTimer(row: StateRow | null, nowMs: number): LiveTimerState {
	if (!row || (row.timer_duration_sec <= 0 && !row.timer_ends_at && row.timer_remaining_sec <= 0)) {
		return { label: '', durationSec: 0, endsAt: '', remainingSec: 0, running: false, expired: false };
	}
	if (row.timer_ends_at) {
		const endMs = Date.parse(row.timer_ends_at);
		if (Number.isFinite(endMs)) {
			const remainingSec = Math.max(0, Math.ceil((endMs - nowMs) / 1000));
			return {
				label: row.timer_label,
				durationSec: row.timer_duration_sec,
				endsAt: row.timer_ends_at,
				remainingSec,
				running: remainingSec > 0,
				expired: remainingSec === 0
			};
		}
	}
	const rem = Math.max(0, row.timer_remaining_sec);
	return {
		label: row.timer_label,
		durationSec: row.timer_duration_sec,
		endsAt: '',
		remainingSec: rem,
		running: false,
		expired: row.timer_duration_sec > 0 && rem === 0
	};
}

function voteCounts(entries: EntryRow[]) {
	let up = 0;
	let sideways = 0;
	let down = 0;
	for (const e of entries) {
		if (e.vote === 'up') up++;
		else if (e.vote === 'sideways') sideways++;
		else if (e.vote === 'down') down++;
	}
	return { up, sideways, down };
}

function formatRound(round: RoundRow, entries: EntryRow[], viewerId: number): LiveRoundState {
	const revealed = !!round.revealed;
	const closed = !!round.closed;
	const mine = entries.find((e) => e.member_id === viewerId);
	const mappedEntries: LiveRoundEntry[] = revealed
		? entries
				.map((e) => {
					const voters = parseUpvoters(e.upvoters);
					return {
						id: e.id,
						memberId: e.member_id,
						name: e.name,
						vote: e.vote,
						body: e.body,
						upvotes: voters.length,
						iUpvoted: voters.includes(viewerId),
						updatedAt: e.updated_at
					};
				})
				.sort((a, b) => {
					if (round.kind === 'vote') {
						const rank = (v: LiveVoteChoice) => (v === 'down' ? 0 : v === 'sideways' ? 1 : 2);
						return rank(a.vote) - rank(b.vote) || a.name.localeCompare(b.name);
					}
					return b.upvotes - a.upvotes || a.updatedAt.localeCompare(b.updatedAt);
				})
		: [];
	return {
		id: round.id,
		kind: round.kind,
		prompt: round.prompt,
		revealed,
		closed,
		createdAt: round.created_at,
		submittedCount: entries.length,
		submittedMemberIds: entries.map((e) => e.member_id),
		myEntry: mine ? { vote: mine.vote, body: mine.body } : null,
		entries: mappedEntries,
		...(round.kind === 'vote' && revealed ? { counts: voteCounts(entries) } : {})
	};
}

export async function getMeetingLiveSnapshot(
	db: D1Database,
	meetingId: number,
	viewerId: number,
	canManage: boolean,
	nowMs = Date.now()
): Promise<MeetingLiveSnapshot> {
	const [state, rounds] = await Promise.all([
		first<StateRow>(db, 'SELECT * FROM meeting_live_state WHERE meeting_id = ?', meetingId).catch(() => null),
		all<RoundRow>(db, 'SELECT * FROM meeting_rounds WHERE meeting_id = ? ORDER BY id DESC LIMIT 40', meetingId).catch(() => [])
	]);
	const roundIds = rounds.map((r) => r.id);
	const entryRows = roundIds.length
		? await all<EntryRow>(
				db,
				`SELECT e.id, e.round_id, e.member_id, m.name, e.vote, e.body, e.upvoters, e.updated_at
				 FROM meeting_round_entries e JOIN members m ON m.id = e.member_id
				 WHERE e.round_id IN (${roundIds.map(() => '?').join(',')})
				 ORDER BY e.updated_at ASC, e.id ASC`,
				...roundIds
			).catch(() => [])
		: [];

	const byRound = new Map<number, EntryRow[]>();
	for (const e of entryRows) {
		const list = byRound.get(e.round_id) ?? [];
		list.push(e);
		byRound.set(e.round_id, list);
	}

	const roundsById: Record<number, LiveRoundState> = {};
	for (const r of rounds) {
		roundsById[r.id] = formatRound(r, byRound.get(r.id) ?? [], viewerId);
	}
	const activeRow = state?.active_round_id ? rounds.find((r) => r.id === state.active_round_id) ?? null : null;
	const activeRound = activeRow ? roundsById[activeRow.id] ?? null : null;

	const recentRounds = rounds
		.filter((r) => r.id !== activeRow?.id)
		.slice(0, 6)
		.map((r) => {
			const entries = byRound.get(r.id) ?? [];
			return {
				id: r.id,
				kind: r.kind,
				prompt: r.prompt,
				revealed: !!r.revealed,
				closed: !!r.closed,
				submittedCount: entries.length,
				...(r.kind === 'vote' && r.revealed ? { counts: voteCounts(entries) } : {})
			};
		});

	return {
		serverNow: new Date(nowMs).toISOString(),
		canManage,
		timer: computeTimer(state, nowMs),
		activeRound,
		roundsById,
		recentRounds
	};
}

async function ensureStateRow(db: D1Database, meetingId: number) {
	await run(db, 'INSERT OR IGNORE INTO meeting_live_state (meeting_id) VALUES (?)', meetingId);
}

export async function startMeetingTimer(db: D1Database, meetingId: number, durationSec: number, label: string, nowMs = Date.now()) {
	const clamped = Math.max(10, Math.min(180 * 60, Math.round(durationSec)));
	const endsAt = new Date(nowMs + clamped * 1000).toISOString();
	await ensureStateRow(db, meetingId);
	await run(
		db,
		`UPDATE meeting_live_state
		 SET timer_label = ?, timer_duration_sec = ?, timer_ends_at = ?, timer_remaining_sec = ?,
		     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
		 WHERE meeting_id = ?`,
		label.trim().slice(0, 120),
		clamped,
		endsAt,
		clamped,
		meetingId
	);
}

export async function pauseMeetingTimer(db: D1Database, meetingId: number, nowMs = Date.now()) {
	const state = await first<StateRow>(db, 'SELECT * FROM meeting_live_state WHERE meeting_id = ?', meetingId);
	if (!state) return;
	const cur = computeTimer(state, nowMs);
	await run(
		db,
		`UPDATE meeting_live_state
		 SET timer_ends_at = '', timer_remaining_sec = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
		 WHERE meeting_id = ?`,
		cur.remainingSec,
		meetingId
	);
}

export async function resumeMeetingTimer(db: D1Database, meetingId: number, nowMs = Date.now()) {
	const state = await first<StateRow>(db, 'SELECT * FROM meeting_live_state WHERE meeting_id = ?', meetingId);
	if (!state || state.timer_remaining_sec <= 0) return;
	const endsAt = new Date(nowMs + state.timer_remaining_sec * 1000).toISOString();
	await run(
		db,
		`UPDATE meeting_live_state
		 SET timer_ends_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
		 WHERE meeting_id = ?`,
		endsAt,
		meetingId
	);
}

export async function adjustMeetingTimer(db: D1Database, meetingId: number, deltaSec: number, nowMs = Date.now()) {
	const state = await first<StateRow>(db, 'SELECT * FROM meeting_live_state WHERE meeting_id = ?', meetingId);
	if (!state) return;
	const cur = computeTimer(state, nowMs);
	const nextRem = Math.max(0, Math.min(180 * 60, cur.remainingSec + Math.round(deltaSec)));
	const nextDur = Math.max(state.timer_duration_sec, nextRem);
	const nextEndsAt = cur.running || (cur.expired && nextRem > 0) ? new Date(nowMs + nextRem * 1000).toISOString() : '';
	await run(
		db,
		`UPDATE meeting_live_state
		 SET timer_duration_sec = ?, timer_remaining_sec = ?, timer_ends_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
		 WHERE meeting_id = ?`,
		nextDur,
		nextRem,
		nextEndsAt,
		meetingId
	);
}

export async function clearMeetingTimer(db: D1Database, meetingId: number) {
	await ensureStateRow(db, meetingId);
	await run(
		db,
		`UPDATE meeting_live_state
		 SET timer_label = '', timer_duration_sec = 0, timer_ends_at = '', timer_remaining_sec = 0,
		     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
		 WHERE meeting_id = ?`,
		meetingId
	);
}

/** Creates an embedded Ask block inside the agenda (can be written beforehand or live; stays inline without hijacking the bottom dock). */
export async function createEmbeddedAsk(
	db: D1Database,
	meetingId: number,
	memberId: number,
	prompt: string
): Promise<number> {
	const cleanPrompt = prompt.trim().slice(0, 240);
	if (!cleanPrompt) throw new Error('Enter a question.');
	const created = await first<{ id: number }>(
		db,
		"INSERT INTO meeting_rounds (meeting_id, kind, prompt, created_by) VALUES (?, 'input', ?, ?) RETURNING id",
		meetingId,
		cleanPrompt,
		memberId
	);
	if (!created) throw new Error('Could not create question.');
	return created.id;
}

export async function startMeetingRound(
	db: D1Database,
	meetingId: number,
	memberId: number,
	kind: 'input' | 'vote',
	prompt: string,
	timerSec = 0,
	nowMs = Date.now()
) {
	const cleanPrompt = prompt.trim().slice(0, 240);
	if (!cleanPrompt) throw new Error('Enter a prompt.');
	await ensureStateRow(db, meetingId);
	const created = await first<{ id: number }>(
		db,
		'INSERT INTO meeting_rounds (meeting_id, kind, prompt, created_by) VALUES (?, ?, ?, ?) RETURNING id',
		meetingId,
		kind,
		cleanPrompt,
		memberId
	);
	if (!created) throw new Error('Could not create round.');
	await run(
		db,
		`UPDATE meeting_live_state SET active_round_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE meeting_id = ?`,
		created.id,
		meetingId
	);
	if (timerSec >= 10) {
		await startMeetingTimer(db, meetingId, timerSec, cleanPrompt, nowMs);
	}
	return created.id;
}

export async function revealMeetingRound(db: D1Database, meetingId: number, roundId: number) {
	await run(db, 'UPDATE meeting_rounds SET revealed = 1 WHERE id = ? AND meeting_id = ?', roundId, meetingId);
}

export async function closeMeetingRound(db: D1Database, meetingId: number, roundId: number) {
	await db.batch([
		db.prepare('UPDATE meeting_rounds SET revealed = 1, closed = 1 WHERE id = ? AND meeting_id = ?').bind(roundId, meetingId),
		db
			.prepare(
				`UPDATE meeting_live_state
				 SET active_round_id = CASE WHEN active_round_id = ? THEN NULL ELSE active_round_id END,
				     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
				 WHERE meeting_id = ?`
			)
			.bind(roundId, meetingId)
	]);
}

export async function reopenMeetingRound(db: D1Database, meetingId: number, roundId: number) {
	const round = await first<{ id: number }>(db, 'SELECT id FROM meeting_rounds WHERE id = ? AND meeting_id = ?', roundId, meetingId);
	if (!round) return;
	await ensureStateRow(db, meetingId);
	await db.batch([
		db.prepare('UPDATE meeting_rounds SET closed = 0 WHERE id = ? AND meeting_id = ?').bind(roundId, meetingId),
		db
			.prepare(`UPDATE meeting_live_state SET active_round_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE meeting_id = ?`)
			.bind(roundId, meetingId)
	]);
}

export async function submitRoundEntry(
	db: D1Database,
	meetingId: number,
	roundId: number,
	memberId: number,
	vote: string,
	body: string
) {
	const round = await first<RoundRow>(db, 'SELECT * FROM meeting_rounds WHERE id = ? AND meeting_id = ?', roundId, meetingId);
	if (!round || round.closed) throw new Error('Round is closed.');
	if (round.kind === 'vote') {
		if (!['up', 'sideways', 'down'].includes(vote)) throw new Error('Pick a vote option.');
		const cleanBody = body.trim().slice(0, 400);
		if (!cleanBody) throw new Error('Explain your reasoning for this vote.');
		await run(
			db,
			`INSERT INTO meeting_round_entries (round_id, member_id, vote, body)
			 VALUES (?, ?, ?, ?)
			 ON CONFLICT (round_id, member_id) DO UPDATE SET
			   vote = excluded.vote,
			   body = excluded.body,
			   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
			roundId,
			memberId,
			vote,
			cleanBody
		);
	} else {
		const cleanBody = body.trim().slice(0, 1000);
		if (!cleanBody) throw new Error('Write a short response first.');
		await run(
			db,
			`INSERT INTO meeting_round_entries (round_id, member_id, vote, body)
			 VALUES (?, ?, '', ?)
			 ON CONFLICT (round_id, member_id) DO UPDATE SET
			   body = excluded.body,
			   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
			roundId,
			memberId,
			cleanBody
		);
	}
}

export async function toggleRoundEntryUpvote(db: D1Database, meetingId: number, entryId: number, memberId: number) {
	const row = await first<{ id: number; upvoters: string; revealed: number; closed: number }>(
		db,
		`SELECT e.id, e.upvoters, r.revealed, r.closed
		 FROM meeting_round_entries e JOIN meeting_rounds r ON r.id = e.round_id
		 WHERE e.id = ? AND r.meeting_id = ?`,
		entryId,
		meetingId
	);
	if (!row || !row.revealed || row.closed) return;
	const voters = parseUpvoters(row.upvoters);
	const next = voters.includes(memberId) ? voters.filter((x) => x !== memberId) : [...voters, memberId];
	await run(db, 'UPDATE meeting_round_entries SET upvoters = ? WHERE id = ?', JSON.stringify(next), row.id);
}
