import type { AttendanceStatus, Form, FormQuestion, MeetingRow, MeetingTeam, Viewer } from './types.ts';
import { esc } from './ui.ts';

export const STATUSES: [AttendanceStatus, string][] = [['present', 'Present'], ['late', 'Late'], ['excused', 'Excused'], ['absent', 'Absent']];
export const attendanceLabel = (status: AttendanceStatus, selfReport: number | null) =>
	status === 'present' ? 'Here' : status === 'late' && selfReport ? 'Partial' : (STATUSES.find(([v]) => v === status)?.[1] ?? '');

export const REPEATS: [string, string][] = [['0', 'Doesn’t repeat'], ['7', 'Weekly'], ['14', 'Every 2 weeks']];
export const MAX_REPEATS = 30;
export const RATINGS = ['1', '2', '3', '4', '5'];
export const FILE_TYPES = '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.png,.jpg,.jpeg,.gif,.webp,.wav,.mp3,.ogg,.flac,.m4a';

export type MeetingListRow = MeetingRow & { present: number; marked: number; actions: number; open_actions: number };
export type Agenda = { id: number; title: string; duration_minutes: number; author_id: number | null; author_name: string; position: number; version: number; removed: number; body: string | null; note_version: number | null };
export type Attachment = { id: string; agenda_id: number | null; author_id: number | null; author_name: string | null; created_at: string | null; name: string; original_name: string; media_type: string; size: number; url: string | null };
export type Content = { agenda: Agenda[]; files: Attachment[] };
export type Revision = { id: number; entry_id: string; version: number; body: string; author_id: number | null; author_name: string; created_at: string };
export type AttendanceRow = { member_id: number; meeting_id: number; status: AttendanceStatus; self_report: number };
export type FormWithCount = Form & { responses: number };

export const questionsOf = (f: Pick<Form, 'questions'>): FormQuestion[] => JSON.parse(f.questions);
export const formUrl = (appUrl: string, f: Pick<Form, 'token'>) => `${appUrl}/f/${f.token}`;
export const bare = (url: string) => url.replace(/^https?:\/\//, '');
export const canWrite = (viewer: Viewer, author: number | null) => viewer.role === 'exec' || author === viewer.id;

export function meetingTeams(m: Pick<MeetingRow, 'team_id' | 'team_name' | 'team_kind' | 'teams_json'>): MeetingTeam[] {
	let list: MeetingTeam[] = [];
	try { list = JSON.parse(m.teams_json ?? '[]'); } catch {}
	if (!list.some((t) => t.id === m.team_id)) list.push({ id: m.team_id, name: m.team_name, kind: m.team_kind });
	return list.sort((a, b) => Number(b.id === m.team_id) - Number(a.id === m.team_id) || a.name.localeCompare(b.name));
}

export const teamNames = (m: Parameters<typeof meetingTeams>[0]) => {
	const items = meetingTeams(m).map((t) => t.name);
	return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
};

export const isAllLeadTitle = (title: string) => /^all[\s-]+leads?[\s-]+meeting$/i.test(title.trim());

/** True when the meeting title already names its team/scope (avoids repeating "All Leads" or "Hardware"). */
export function titleMentionsTeam(title: string, teamLabel: string, allLeads = false): boolean {
	if (!teamLabel) return false;
	const t = title.toLowerCase(), raw = teamLabel.toLowerCase();
	if (t.includes(raw)) return true;
	if (allLeads && /all[\s-]?leads?/i.test(title)) return true;
	const firstWord = raw.split(/\s+/)[0];
	return !!firstWord && firstWord.length >= 4 && t.includes(firstWord);
}

/** Strips a redundant leading "<Team> (Team)?" prefix when the team is already shown alongside it. */
export function stripTeamPrefix(title: string, teamLabel: string, allLeads = false): string {
	const trimmed = title.trim();
	if (!teamLabel) return trimmed;
	const candidates = [teamLabel];
	const firstWord = teamLabel.split(/\s+/)[0];
	if (firstWord && firstWord.length >= 4 && firstWord.toLowerCase() !== teamLabel.toLowerCase()) candidates.push(firstWord);
	if (allLeads) candidates.push('All-Lead', 'All Leads', 'All Lead');
	for (const c of candidates) {
		const escRe = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const m = trimmed.match(new RegExp(`^${escRe}(?:\\s+team)?(?:\\s*[:\\-–—]\\s*|\\s+)(.+)$`, 'i'));
		const rest = m?.[1]?.trim() ?? '';
		if (rest && (rest.split(/\s+/).length >= 2 || rest.length >= 10)) return rest;
	}
	return trimmed;
}

/** Qualifies a generic meeting title ("Weekly Meeting") with its team when shown without a Team column. */
export function qualifiedMeetingTitle(title: string, teamLabel: string, allLeads = false): string {
	const t = title.trim();
	if (!teamLabel || titleMentionsTeam(t, teamLabel, allLeads)) return t;
	return `${teamLabel} — ${t}`;
}
export const requestsWrittenUpdates = (m: Pick<MeetingRow, 'kind' | 'all_leads' | 'team_kind'> & { invite_only?: number }) =>
	m.kind === 'meeting' && !m.invite_only && (!!m.all_leads || m.team_kind === 'exec');

export type ChecklistLine = { title: string; done: boolean };
export type DecisionLine = { question: string; summary: string };
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const checklistLine = (i: ChecklistLine) => `- [${i.done ? 'x' : ' '}] ${oneLine(i.title)}`;
const decisionLine = (d: DecisionLine) => `- ${[oneLine(d.question), oneLine(d.summary) && `→ ${oneLine(d.summary)}`].filter(Boolean).join(' ')}`;

export function agendaDocument(agenda: string, checklist: ChecklistLine[], decisions: DecisionLine[]) {
	return `${[agenda.trim(), ['## Checklist', ...checklist.map(checklistLine)].join('\n'), ['## Decisions', ...decisions.map(decisionLine)].join('\n')].filter(Boolean).join('\n\n')}\n`;
}

const SECTION_RE = /^\s{0,3}(?:#{1,6}\s*)?(?:\*\*|__)?(checklist|decisions)(?:\*\*|__)?\s*:?\s*$/i;
const HEADING_RE = /^\s{0,3}#{1,6}\s/;
const MARKER_RE = /^\s*(?:[-*+•]|\d+[.)])\s+/;
const BOX_RE = /^\[([ xX]?)\]\s*/;
const ARROW_RE = /\s*(?:→|->|=>)\s*/;

export function parseAgendaDocument(text: string) {
	const agenda: string[] = [];
	let checklist: ChecklistLine[] | null = null, decisions: DecisionLine[] | null = null, section: 'checklist' | 'decisions' | null = null;
	for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
		const head = SECTION_RE.exec(raw);
		if (head) { section = head[1].toLowerCase() as 'checklist' | 'decisions'; if (section === 'checklist') checklist ??= []; else decisions ??= []; continue; }
		if (section && HEADING_RE.test(raw)) section = null;
		if (!section) { agenda.push(raw); continue; }
		let line = raw.replace(MARKER_RE, '').trim();
		const box = BOX_RE.exec(line);
		if (box) line = line.slice(box[0].length).trim();
		if (!line) continue;
		if (section === 'checklist') { checklist!.push({ title: line, done: box?.[1].toLowerCase() === 'x' }); continue; }
		const arrow = ARROW_RE.exec(line);
		const question = arrow ? line.slice(0, arrow.index).trim() : line;
		const summary = arrow ? line.slice(arrow.index + arrow[0].length).trim() : '';
		if (question || summary) decisions!.push({ question, summary });
	}
	return { agenda: agenda.join('\n').trim(), checklist, decisions };
}

export const sameChecklistLine = (a: ChecklistLine, b: ChecklistLine) => oneLine(a.title) === oneLine(b.title) && a.done === b.done;
export const sameDecisionLine = (a: DecisionLine, b: DecisionLine) => oneLine(a.question) === oneLine(b.question) && oneLine(a.summary) === oneLine(b.summary);
export const checklistKey = (item: ChecklistLine) => oneLine(item.title);
export const decisionKey = (d: DecisionLine) => oneLine(d.question) || oneLine(d.summary);

export function planLines<T>(before: { id: number; line: T }[], after: T[], same: (a: T, b: T) => boolean, key: (line: T) => string) {
	const taken = new Set<number>();
	const find = (line: T, fits: (a: T, b: T) => boolean) => { const i = before.findIndex((b, idx) => !taken.has(idx) && fits(b.line, line)); if (i >= 0) taken.add(i); return i; };
	const unchanged = after.map((line) => find(line, same));
	const sameKey = after.map((line, j) => (unchanged[j] >= 0 ? -1 : find(line, (a, b) => !!key(a) && key(a) === key(b))));
	const left = before.map((_, i) => i).filter((i) => !taken.has(i));
	const edits: { id: number; from: T; to: T }[] = [], added: T[] = [], order: (number | null)[] = [];
	after.forEach((line, j) => {
		if (unchanged[j] >= 0) return void order.push(before[unchanged[j]].id);
		const old = sameKey[j] >= 0 ? sameKey[j] : left.shift();
		if (old === undefined) return void (added.push(line), order.push(null));
		edits.push({ id: before[old].id, from: before[old].line, to: line });
		order.push(before[old].id);
	});
	return { edits, added, removed: left.map((i) => before[i].id), order };
}

export type AgendaTimebox = { id: string; minutes: number; label: string };
export type LiveVoteChoice = '' | 'up' | 'sideways' | 'down';
export type LiveRoundEntry = { id: number; memberId: number; name: string; vote: LiveVoteChoice; body: string; upvotes: number; iUpvoted: boolean; updatedAt: string };
export type LiveRoundState = { id: number; kind: 'input' | 'vote'; prompt: string; revealed: boolean; closed: boolean; createdAt: string; submittedCount: number; submittedMemberIds?: number[]; myEntry: { vote: LiveVoteChoice; body: string } | null; entries: LiveRoundEntry[]; counts?: { up: number; sideways: number; down: number } };
export type LiveTimerState = { label: string; durationSec: number; endsAt: string; remainingSec: number; running: boolean; expired: boolean };
export type LiveDecisionBlock = {
	id: number; title: string; rule: string; scope: string; teamId: number | null; scopeLabel: string; status: 'proposed' | 'active' | 'superseded' | 'retired' | 'rejected';
	decidedHow: string; ownerName: string; stats: { agree: number; tweak: number; disagree: number; total: number; hasMajority: boolean; summary: string };
	myVote: { vote: 'agree' | 'tweak' | 'disagree'; reason: string } | null;
	votes: Array<{ id: number; memberId: number; name: string; vote: 'agree' | 'tweak' | 'disagree'; reason: string }>;
	canVote: boolean; canManage: boolean; isPresident: boolean;
};
export type LiveMeetingUpdate = { member_id: number; name: string; body: string; updated_at: string };
export type MeetingLiveSnapshot = {
	serverNow: string; canManage: boolean; timer: LiveTimerState; activeRound: LiveRoundState | null;
	roundsById?: Record<number, LiveRoundState>; decisionsById?: Record<number, LiveDecisionBlock>; updates?: LiveMeetingUpdate[];
	agenda?: string; attendanceById?: Record<number, string | null>;
	recentRounds: Array<{ id: number; kind: 'input' | 'vote'; prompt: string; revealed: boolean; closed: boolean; submittedCount: number; counts?: { up: number; sideways: number; down: number } }>;
};

const TIMEBOX_RE = /(?:\[(\d{1,3})\s*(?:m|min|mins|minute|minutes)\]|(?:\(\s*~?\s*(\d{1,3})\s*(?:m|min|mins|minute|minutes)\s*\)))/i;

function stripTagsToLines(src: string): string[] {
	if (!src.trim()) return [];
	if (/<[a-z][\s\S]*>/i.test(src)) {
		return src.replace(/<\/(?:p|li|h[1-6]|div|blockquote|tr)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
			.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
			.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
	}
	return src.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]\s*(?:\[[ xX]\]\s*)?|#{1,6}\s+|>\s*)/, '').replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim()).filter(Boolean);
}

export function cleanItemTitle(raw: string): string {
	const t = (raw.split(/\r?\n/)[0] ?? '').replace(TIMEBOX_RE, '').trim();
	const unwrapped = /^\s*\[(?:added by ai|ai(?:\s+note|\s+suggestion)?)\s*[:—–-]\s*/i.test(t) ? t.replace(/^\s*\[(?:added by ai|ai(?:\s+note|\s+suggestion)?)\s*[:—–-]\s*/i, '').replace(/\]\s*$/, '') : t;
	return unwrapped.replace(/\s*\[(?:added by ai|ai)[^\]]*\]/gi, '').replace(/^[\s\-–—:·•]+/, '').replace(/\s+/g, ' ').trim().slice(0, 72);
}

export function extractItemTimeboxMinutes(text: string): number | null {
	const m = TIMEBOX_RE.exec(text);
	const mins = m ? Number(m[1] ?? m[2]) : NaN;
	return Number.isInteger(mins) && mins >= 1 && mins <= 180 ? mins : null;
}

export function extractAgendaTimeboxes(agenda: string): AgendaTimebox[] {
	const out: AgendaTimebox[] = [], seen = new Set<string>();
	for (const line of stripTagsToLines(agenda)) {
		const minutes = extractItemTimeboxMinutes(line);
		if (!minutes) continue;
		const label = (cleanItemTitle(line) || `${minutes} min timer`).slice(0, 72);
		const k = `${minutes}:${label.toLowerCase()}`;
		if (!seen.has(k)) { seen.add(k); out.push({ id: `tb-${out.length + 1}`, minutes, label }); }
	}
	return out;
}

export const formatCountdown = (sec: number) => {
	const c = Math.max(0, Math.floor(sec));
	return `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`;
};

export function roundToNoteHtml(round: LiveRoundState): string {
	if (round.kind === 'vote') {
		const c = round.counts ?? { up: 0, sideways: 0, down: 0 };
		const parts = [`<p><strong>Vote — ${esc(round.prompt)}:</strong> ${c.up} Yes · ${c.sideways} Refine · ${c.down} No</p>`];
		for (const e of round.entries.filter((x) => x.body.trim())) {
			parts.push(`<p>[${e.vote === 'down' ? 'No' : e.vote === 'sideways' ? 'Refine' : 'Yes'}] <strong>${esc(e.name)}:</strong> ${esc(e.body.trim())}</p>`);
		}
		return `<blockquote>${parts.join('')}</blockquote>`;
	}
	const sorted = [...round.entries].sort((a, b) => b.upvotes - a.upvotes || a.updatedAt.localeCompare(b.updatedAt));
	return `<blockquote><p><strong>Silent input — ${esc(round.prompt)}</strong> (${sorted.length})</p>${sorted.map((e) => `<p><strong>${esc(e.name)}${e.upvotes > 0 ? ` (+${e.upvotes})` : ''}:</strong> ${esc(e.body.trim())}</p>`).join('')}</blockquote>`;
}
