// Optional agenda timebox parsing & live-round formatting helpers (shared client + server).

export type AgendaTimebox = {
	id: string;
	minutes: number;
	label: string;
};

export type LiveVoteChoice = '' | 'up' | 'sideways' | 'down';

export type LiveRoundEntry = {
	id: number;
	memberId: number;
	name: string;
	vote: LiveVoteChoice;
	body: string;
	upvotes: number;
	iUpvoted: boolean;
	updatedAt: string;
};

export type LiveRoundState = {
	id: number;
	kind: 'input' | 'vote';
	prompt: string;
	revealed: boolean;
	closed: boolean;
	createdAt: string;
	submittedCount: number;
	submittedMemberIds?: number[];
	myEntry: { vote: LiveVoteChoice; body: string } | null;
	entries: LiveRoundEntry[];
	counts?: { up: number; sideways: number; down: number };
};

export type LiveTimerState = {
	label: string;
	durationSec: number;
	endsAt: string;
	remainingSec: number;
	running: boolean;
	expired: boolean;
};

export type LiveDecisionBlock = {
	id: number;
	title: string;
	rule: string;
	scope: string;
	scopeLabel: string;
	status: 'proposed' | 'active' | 'superseded' | 'retired';
	decidedHow: string;
	ownerName: string;
	stats: { agree: number; tweak: number; disagree: number; total: number; hasMajority: boolean; summary: string };
	myVote: { vote: 'agree' | 'tweak' | 'disagree'; reason: string } | null;
	votes: Array<{ id: number; memberId: number; name: string; vote: 'agree' | 'tweak' | 'disagree'; reason: string }>;
	canVote: boolean;
	canManage: boolean;
	isPresident: boolean;
};

export type LiveMeetingUpdate = {
	member_id: number;
	name: string;
	body: string;
	updated_at: string;
};

export type MeetingLiveSnapshot = {
	serverNow: string;
	canManage: boolean;
	timer: LiveTimerState;
	activeRound: LiveRoundState | null;
	roundsById?: Record<number, LiveRoundState>;
	decisionsById?: Record<number, LiveDecisionBlock>;
	updates?: LiveMeetingUpdate[];
	agenda?: string;
	attendanceById?: Record<number, string | null>;
	recentRounds: Array<{
		id: number;
		kind: 'input' | 'vote';
		prompt: string;
		revealed: boolean;
		closed: boolean;
		submittedCount: number;
		counts?: { up: number; sideways: number; down: number };
	}>;
};

const TIMEBOX_RE = /(?:\[(\d{1,3})\s*(?:m|min|mins|minute|minutes)\]|(?:\(\s*~?\s*(\d{1,3})\s*(?:m|min|mins|minute|minutes)\s*\)))/i;

function decodeBasicEntities(s: string): string {
	return s
		.replace(/&nbsp;/gi, ' ')
		.replace(/&amp;/gi, '&')
		.replace(/&lt;/gi, '<')
		.replace(/&gt;/gi, '>')
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'");
}

function stripTagsToLines(src: string): string[] {
	if (!src.trim()) return [];
	if (/<[a-z][\s\S]*>/i.test(src)) {
		const blockSplit = src
			.replace(/<\/(?:p|li|h[1-6]|div|blockquote|tr)>/gi, '\n')
			.replace(/<br\s*\/?>/gi, '\n')
			.replace(/<[^>]+>/g, '');
		return decodeBasicEntities(blockSplit)
			.split(/\r?\n/)
			.map((l) => l.replace(/\s+/g, ' ').trim())
			.filter(Boolean);
	}
	return src
		.split(/\r?\n/)
		.map((l) => l.replace(/^\s*(?:[-*•]\s*(?:\[[ xX]\]\s*)?|#{1,6}\s+|>\s*)/, '').replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim())
		.filter(Boolean);
}

export function cleanItemTitle(raw: string): string {
	const firstLine = raw.split(/\r?\n/)[0] ?? '';
	const withoutTime = firstLine.replace(TIMEBOX_RE, '').trim();
	const unwrappedAi = /^\s*\[(?:added by ai|ai(?:\s+note|\s+suggestion)?)\s*[:—–-]\s*/i.test(withoutTime)
		? withoutTime.replace(/^\s*\[(?:added by ai|ai(?:\s+note|\s+suggestion)?)\s*[:—–-]\s*/i, '').replace(/\]\s*$/, '')
		: withoutTime;
	return unwrappedAi
		.replace(/\s*\[(?:added by ai|ai)[^\]]*\]/gi, '')
		.replace(/^[\s\-–—:·•]+/, '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 72);
}

/**
 * Extracts an optional timebox duration (in minutes) from a single agenda item's text
 * (e.g. `[4m]`, `(~5 min)`, `(14m)` anywhere inside that item or its sub-notes).
 */
export function extractItemTimeboxMinutes(text: string): number | null {
	const m = TIMEBOX_RE.exec(text);
	if (!m) return null;
	const minutes = Number(m[1] ?? m[2]);
	if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) return null;
	return minutes;
}

/**
 * Extracts optional timeboxed items like `[6m] Updates to the Hub` or `Git workflow (14 min)` from an agenda.
 * Returns an empty list if the agenda doesn't use timeboxes.
 */
export function extractAgendaTimeboxes(agenda: string): AgendaTimebox[] {
	const lines = stripTagsToLines(agenda);
	const out: AgendaTimebox[] = [];
	const seen = new Set<string>();
	for (const line of lines) {
		const m = TIMEBOX_RE.exec(line);
		if (!m) continue;
		const minutes = Number(m[1] ?? m[2]);
		if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) continue;
		const withoutTime = line.replace(TIMEBOX_RE, '').trim();
		const unwrappedAi = /^\s*\[(?:added by ai|ai(?:\s+note|\s+suggestion)?)\s*[:—–-]\s*/i.test(withoutTime)
			? withoutTime.replace(/^\s*\[(?:added by ai|ai(?:\s+note|\s+suggestion)?)\s*[:—–-]\s*/i, '').replace(/\]\s*$/, '')
			: withoutTime;
		const cleaned = unwrappedAi
			.replace(/\s*\[(?:added by ai|ai)[^\]]*\]/gi, '')
			.replace(/^[\s\-–—:·•]+/, '')
			.replace(/\s+/g, ' ')
			.trim();
		const label = (cleaned || `${minutes} min timer`).slice(0, 72);
		const key = `${minutes}:${label.toLowerCase()}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({ id: `tb-${out.length + 1}`, minutes, label });
	}
	return out;
}

export function formatCountdown(sec: number): string {
	const clamped = Math.max(0, Math.floor(sec));
	const m = Math.floor(clamped / 60);
	const s = clamped % 60;
	return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function escHtml(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Formats a revealed round into a clean blue-note blockquote for insertion into the meeting agenda. */
export function roundToNoteHtml(round: LiveRoundState): string {
	if (round.kind === 'vote') {
		const c = round.counts ?? { up: 0, sideways: 0, down: 0 };
		const parts = [
			`<p><strong>Vote — ${escHtml(round.prompt)}:</strong> ${c.up} Support · ${c.sideways} Refine · ${c.down} Oppose</p>`
		];
		const noted = round.entries.filter((e) => e.body.trim());
		for (const e of noted) {
			const label = e.vote === 'down' ? 'Oppose' : e.vote === 'sideways' ? 'Refine' : 'Support';
			parts.push(`<p>[${label}] <strong>${escHtml(e.name)}:</strong> ${escHtml(e.body.trim())}</p>`);
		}
		return `<blockquote>${parts.join('')}</blockquote>`;
	}
	const sorted = [...round.entries].sort((a, b) => b.upvotes - a.upvotes || a.updatedAt.localeCompare(b.updatedAt));
	const parts = [`<p><strong>Silent input — ${escHtml(round.prompt)}</strong> (${sorted.length})</p>`];
	for (const e of sorted) {
		const up = e.upvotes > 0 ? ` (+${e.upvotes})` : '';
		parts.push(`<p><strong>${escHtml(e.name)}${up}:</strong> ${escHtml(e.body.trim())}</p>`);
	}
	return `<blockquote>${parts.join('')}</blockquote>`;
}
