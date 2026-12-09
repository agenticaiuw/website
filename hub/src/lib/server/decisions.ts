import { todayIn } from '../dates.ts';
import {
	canManageDecision,
	canSeeDecision,
	canVoteOnDecision,
	computeVoteStats,
	isPresident,
	normalizeDecisionVote,
	normalizeScope,
	normalizeStatus,
	scopeLabel,
	type DecisionRow,
	type DecisionScope,
	type DecisionStatus,
	type DecisionVoteChoice,
	type DecisionVoteRow,
	type DecisionVoteStats
} from '../decisions.ts';
import type { LiveDecisionBlock } from '../agenda-timeboxes.ts';
import { isExec } from '../perm.ts';
import type { Viewer } from '../types.ts';
import { all, first, nowIso, run } from './db.ts';

export const DECISION_SELECT = `
	SELECT d.id, d.title, d.rule, d.rationale, d.scope, d.team_id,
	       t.name AS team_name, t.kind AS team_kind,
	       d.status, d.owner_id, ow.name AS owner_name,
	       d.decided_on, d.review_on,
	       d.source_meeting_id, m.title AS source_meeting_title, m.date AS source_meeting_date,
	       d.source_round_id, d.vote_summary, d.decided_how,
	       d.replaces_id, rep.title AS replaces_title,
	       d.superseded_by, sup.title AS superseded_by_title,
	       d.kb_slug, d.created_by, cr.name AS created_by_name, d.updated_by,
	       d.created_at, d.updated_at,
	       (SELECT COUNT(*) FROM club_decision_votes dv WHERE dv.decision_id = d.id AND dv.vote = 'agree') AS agree_count,
	       (SELECT COUNT(*) FROM club_decision_votes dv WHERE dv.decision_id = d.id AND dv.vote = 'tweak') AS tweak_count,
	       (SELECT COUNT(*) FROM club_decision_votes dv WHERE dv.decision_id = d.id AND dv.vote = 'disagree') AS disagree_count
	FROM club_decisions d
	LEFT JOIN teams t ON t.id = d.team_id
	LEFT JOIN members ow ON ow.id = d.owner_id
	LEFT JOIN meetings m ON m.id = d.source_meeting_id
	LEFT JOIN club_decisions rep ON rep.id = d.replaces_id
	LEFT JOIN club_decisions sup ON sup.id = d.superseded_by
	LEFT JOIN members cr ON cr.id = d.created_by
`;

function cleanDate(raw: unknown): string {
	const s = String(raw ?? '').trim();
	return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

export async function listVisibleDecisions(
	db: D1Database,
	v: Viewer,
	opts: {
		status?: DecisionStatus | 'all' | 'past';
		scope?: DecisionScope | 'all';
		teamId?: number | null;
		meetingId?: number | null;
		limit?: number;
	} = {}
): Promise<DecisionRow[]> {
	const where: string[] = ['1=1'];
	const params: unknown[] = [];

	if (opts.status === 'past') {
		where.push("d.status IN ('superseded', 'retired')");
	} else if (opts.status && opts.status !== 'all') {
		where.push('d.status = ?');
		params.push(opts.status);
	}
	if (opts.scope && opts.scope !== 'all') {
		where.push('d.scope = ?');
		params.push(opts.scope);
	}
	if (opts.teamId) {
		where.push('d.team_id = ?');
		params.push(opts.teamId);
	}
	if (opts.meetingId) {
		where.push('d.source_meeting_id = ?');
		params.push(opts.meetingId);
	}

	const limit = Math.max(1, Math.min(200, opts.limit ?? 100));
	const rows = await all<DecisionRow>(
		db,
		`${DECISION_SELECT}
		 WHERE ${where.join(' AND ')}
		 ORDER BY
		   CASE d.status WHEN 'active' THEN 0 WHEN 'proposed' THEN 1 WHEN 'superseded' THEN 2 ELSE 3 END,
		   COALESCE(NULLIF(d.decided_on, ''), substr(d.created_at, 1, 10)) DESC,
		   d.id DESC
		 LIMIT ?`,
		...params,
		limit
	).catch(() => []);

	return rows.filter((d) => canSeeDecision(v, d));
}

export async function getDecisionById(db: D1Database, v: Viewer, id: number): Promise<DecisionRow | null> {
	if (!Number.isInteger(id) || id < 1) return null;
	const row = await first<DecisionRow>(db, `${DECISION_SELECT} WHERE d.id = ?`, id).catch(() => null);
	if (!row || !canSeeDecision(v, row)) return null;
	return row;
}

export async function listDecisionVotes(db: D1Database, decisionId: number): Promise<DecisionVoteRow[]> {
	return all<DecisionVoteRow>(
		db,
		`SELECT dv.id, dv.decision_id, dv.member_id, m.name AS member_name, dv.vote, dv.reason, dv.voted_at
		 FROM club_decision_votes dv
		 JOIN members m ON m.id = dv.member_id
		 WHERE dv.decision_id = ?
		 ORDER BY
		   CASE dv.vote WHEN 'disagree' THEN 0 WHEN 'tweak' THEN 1 ELSE 2 END,
		   dv.voted_at ASC`,
		decisionId
	).catch(() => []);
}

export async function listDecisionsSupersededBy(db: D1Database, v: Viewer, decisionId: number): Promise<DecisionRow[]> {
	const rows = await all<DecisionRow>(
		db,
		`${DECISION_SELECT} WHERE d.superseded_by = ? ORDER BY d.decided_on DESC, d.id DESC`,
		decisionId
	).catch(() => []);
	return rows.filter((d) => canSeeDecision(v, d));
}

/** Pending replacement proposals trying to overturn an active decision. */
export async function listPendingOverturns(db: D1Database, v: Viewer, targetId: number): Promise<DecisionRow[]> {
	const rows = await all<DecisionRow>(
		db,
		`${DECISION_SELECT} WHERE d.replaces_id = ? AND d.status = 'proposed' ORDER BY d.created_at DESC`,
		targetId
	).catch(() => []);
	return rows.filter((d) => canSeeDecision(v, d));
}

/** Active enforced decisions relevant to a specific team. */
export async function activeDecisionsForTeam(db: D1Database, v: Viewer, teamId: number): Promise<DecisionRow[]> {
	const rows = await all<DecisionRow>(
		db,
		`${DECISION_SELECT}
		 WHERE d.status = 'active' AND d.scope = 'team' AND d.team_id = ?
		 ORDER BY COALESCE(NULLIF(d.decided_on, ''), substr(d.created_at, 1, 10)) DESC, d.id DESC
		 LIMIT 25`,
		teamId
	).catch(() => []);
	return rows.filter((d) => canSeeDecision(v, d));
}

/** Active enforced decisions that apply to this viewer on Home. */
export async function activeDecisionsForHome(db: D1Database, v: Viewer, limit = 8): Promise<DecisionRow[]> {
	const rows = await listVisibleDecisions(db, v, { status: 'active', limit: 60 });
	const relevant = rows.filter((d) => {
		if (d.scope === 'club') return true;
		if (d.scope === 'all_leads') return isExec(v) || v.leadOf.size > 0;
		if (d.scope === 'exec') return isExec(v);
		if (d.scope === 'team') return d.team_id !== null && (v.teamIds.has(d.team_id) || v.leadOf.has(d.team_id));
		return false;
	});
	return relevant.slice(0, limit);
}

export async function decisionsFromMeeting(db: D1Database, v: Viewer, meetingId: number): Promise<DecisionRow[]> {
	return listVisibleDecisions(db, v, { meetingId, limit: 30 });
}

export type DecisionWriteInput = {
	title: string;
	rule?: string;
	rationale?: string;
	scope?: DecisionScope;
	teamId?: number | null;
	status?: DecisionStatus;
	ownerId?: number | null;
	decidedOn?: string;
	reviewOn?: string;
	sourceMeetingId?: number | null;
	sourceRoundId?: number | null;
	voteSummary?: string;
	decidedHow?: string;
	replacesId?: number | null;
	kbSlug?: string;
	/** Automatically record creator's opening 👍 Agree vote when creating a proposal. */
	creatorVoteReason?: string;
};

async function syncVoteSummary(db: D1Database, decisionId: number): Promise<DecisionVoteStats> {
	const votes = await listDecisionVotes(db, decisionId);
	const stats = computeVoteStats(votes);
	await run(db, 'UPDATE club_decisions SET vote_summary = ? WHERE id = ?', stats.summary, decisionId);
	return stats;
}

export async function createDecision(
	db: D1Database,
	v: Viewer,
	input: DecisionWriteInput,
	zone = 'America/Chicago'
): Promise<{ id: number; status: DecisionStatus }> {
	const title = input.title.trim().slice(0, 200);
	if (!title) throw new Error('Title is required');

	let scope = normalizeScope(input.scope);
	let teamId = scope === 'team' && input.teamId && input.teamId > 0 ? input.teamId : null;
	if (scope === 'team' && !teamId) scope = 'club';

	if (!isExec(v) && v.leadOf.size === 0) {
		throw new Error('Only execs and team leads can propose or create decisions');
	}

	const president = isPresident(v);
	const requested = normalizeStatus(input.status ?? 'proposed');
	// Only the President can create an immediately Active decision with zero votes; everyone else starts as Proposed for majority vote
	// (except internal promoteRoundToDecision when majority vote is already proven).
	let status: DecisionStatus = requested;
	let decidedHow = (input.decidedHow ?? '').trim();
	if (status === 'active') {
		if (decidedHow === 'majority_vote' && canManageDecision(v, { scope, team_id: teamId })) {
			// Already backed by a majority vote (e.g. from a meeting Quick Vote).
		} else if (president) {
			decidedHow = decidedHow || 'president_decision';
		} else {
			status = 'proposed';
			decidedHow = '';
		}
	}

	const rule = (input.rule ?? '').trim().slice(0, 4000);
	const rationale = (input.rationale ?? '').trim().slice(0, 4000);
	const ownerId = input.ownerId && input.ownerId > 0 ? input.ownerId : v.id;
	const decidedOn = cleanDate(input.decidedOn) || (status === 'active' ? todayIn(zone) : '');
	const reviewOn = cleanDate(input.reviewOn);
	const sourceMeetingId = input.sourceMeetingId && input.sourceMeetingId > 0 ? input.sourceMeetingId : null;
	const sourceRoundId = input.sourceRoundId && input.sourceRoundId > 0 ? input.sourceRoundId : null;
	const replacesId = input.replacesId && input.replacesId > 0 ? input.replacesId : null;
	const voteSummary = (input.voteSummary ?? '').trim().slice(0, 120);
	const kbSlug = (input.kbSlug ?? '').trim().slice(0, 160);
	const now = nowIso();

	const res = await run(
		db,
		`INSERT INTO club_decisions (
			title, rule, rationale, scope, team_id, status, owner_id,
			decided_on, review_on, source_meeting_id, source_round_id, vote_summary, decided_how,
			replaces_id, kb_slug, created_by, updated_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		title,
		rule,
		rationale,
		scope,
		teamId,
		status,
		ownerId,
		decidedOn,
		reviewOn,
		sourceMeetingId,
		sourceRoundId,
		voteSummary,
		decidedHow,
		replacesId,
		kbSlug,
		v.id,
		v.id,
		now,
		now
	);
	const newId = Number(res.meta.last_row_id);

	// If created directly from the UI (not from a meeting round whose individual votes are copied separately),
	// record the proposer's opening 👍 Agree vote only when reasoning is provided.
	if (!sourceRoundId && input.creatorVoteReason !== undefined && input.creatorVoteReason.trim()) {
		await run(
			db,
			`INSERT OR IGNORE INTO club_decision_votes (decision_id, member_id, vote, reason, voted_at)
			 VALUES (?, ?, 'agree', ?, ?)`,
			newId,
			v.id,
			input.creatorVoteReason.trim().slice(0, 600),
			now
		);
		await syncVoteSummary(db, newId);
	}

	// If President immediately activated a replacement decision, supersede the old decision cleanly.
	if (status === 'active' && replacesId) {
		await run(
			db,
			"UPDATE club_decisions SET status = 'superseded', superseded_by = ?, updated_by = ?, updated_at = ? WHERE id = ?",
			newId,
			v.id,
			now,
			replacesId
		);
	}

	return { id: newId, status };
}

/** Record or update a member's 👍 Agree / ✋ Tweak / 👎 Disagree vote + reason on a decision. */
export async function castDecisionVote(
	db: D1Database,
	v: Viewer,
	decisionId: number,
	rawVote: string,
	reason = ''
): Promise<DecisionVoteStats> {
	const existing = await getDecisionById(db, v, decisionId);
	if (!existing) throw new Error('Decision not found');
	if (!canVoteOnDecision(v, existing)) throw new Error('You cannot vote on this decision');
	if (existing.status === 'superseded' || existing.status === 'retired') {
		throw new Error('Voting is closed on past decisions');
	}
	const vote = normalizeDecisionVote(rawVote) as DecisionVoteChoice | '';
	if (!vote) throw new Error('Pick Support, Refine, or Oppose');

	const cleanReason = reason.trim().slice(0, 600);
	if (!cleanReason) {
		throw new Error('Please explain your reasoning before recording your vote');
	}
	const now = nowIso();
	await run(
		db,
		`INSERT INTO club_decision_votes (decision_id, member_id, vote, reason, voted_at)
		 VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(decision_id, member_id) DO UPDATE SET
		   vote = excluded.vote,
		   reason = excluded.reason,
		   voted_at = excluded.voted_at`,
		decisionId,
		v.id,
		vote,
		cleanReason,
		now
	);
	return syncVoteSummary(db, decisionId);
}

/**
 * Confirm a Proposed decision into Active (and automatically supersede `replaces_id` if it overturns an older rule).
 * - Standard path: requires strict majority vote (>50% Agree) + manager/exec permission.
 * - President ultimate power: President can confirm even without majority vote (explicitly logged as `president_decision`).
 */
export async function confirmDecision(
	db: D1Database,
	v: Viewer,
	decisionId: number,
	zone = 'America/Chicago'
): Promise<DecisionRow> {
	const existing = await getDecisionById(db, v, decisionId);
	if (!existing) throw new Error('Decision not found');
	const president = isPresident(v);
	if (!president && !canManageDecision(v, existing)) {
		throw new Error('You do not have permission to confirm this decision');
	}
	const stats = await syncVoteSummary(db, decisionId);
	if (!stats.hasMajority && !president) {
		throw new Error('A majority vote (>50% Agree) is required to confirm this decision (only the President can override)');
	}

	const decidedHow = stats.hasMajority ? 'majority_vote' : 'president_decision';
	const now = nowIso();
	const decidedOn = existing.decided_on || todayIn(zone);

	await run(
		db,
		`UPDATE club_decisions
		 SET status = 'active', decided_on = ?, decided_how = ?, vote_summary = ?, updated_by = ?, updated_at = ?
		 WHERE id = ?`,
		decidedOn,
		decidedHow,
		stats.summary,
		v.id,
		now,
		decisionId
	);

	// If this confirmed decision was proposed to overturn an older active decision, mark the old one superseded!
	if (existing.replaces_id) {
		await run(
			db,
			"UPDATE club_decisions SET status = 'superseded', superseded_by = ?, updated_by = ?, updated_at = ? WHERE id = ?",
			decisionId,
			v.id,
			now,
			existing.replaces_id
		);
	}

	return (await getDecisionById(db, v, decisionId))!;
}

/**
 * Retire or veto a decision directly.
 * - Proposed decisions: President (veto) or creator/manager can withdraw/retire.
 * - Active decisions: ONLY the President can overturn/retire directly without a replacement majority vote.
 */
export async function retireOrVetoDecision(
	db: D1Database,
	v: Viewer,
	decisionId: number,
	note = ''
): Promise<DecisionRow> {
	const existing = await getDecisionById(db, v, decisionId);
	if (!existing) throw new Error('Decision not found');
	const president = isPresident(v);

	if (existing.status === 'active' && !president) {
		throw new Error('Overturning an active decision requires a replacement proposal with majority vote (or President authority)');
	}
	if (!president && !canManageDecision(v, existing) && existing.created_by !== v.id) {
		throw new Error('You do not have permission to retire this decision');
	}

	const how = president ? (existing.status === 'active' ? 'president_override' : 'president_veto') : '';
	const extra = note.trim() ? `\n\n${existing.status === 'active' ? 'Overturn note' : 'Veto/close note'} (${v.name}): ${note.trim()}` : '';
	const nextRationale = `${existing.rationale}${extra}`.trim().slice(0, 4000);

	await run(
		db,
		"UPDATE club_decisions SET status = 'retired', decided_how = CASE WHEN ? != '' THEN ? ELSE decided_how END, rationale = ?, updated_by = ?, updated_at = ? WHERE id = ?",
		how,
		how,
		nextRationale,
		v.id,
		nowIso(),
		decisionId
	);
	return (await getDecisionById(db, v, decisionId))!;
}

export async function updateDecision(
	db: D1Database,
	v: Viewer,
	id: number,
	patch: Partial<DecisionWriteInput>,
	zone = 'America/Chicago'
): Promise<DecisionRow> {
	const existing = await getDecisionById(db, v, id);
	if (!existing) throw new Error('Decision not found');
	const president = isPresident(v);
	if (!president && !canManageDecision(v, existing)) throw new Error('You do not have permission to edit this decision');

	const title = patch.title !== undefined ? patch.title.trim().slice(0, 200) : existing.title;
	if (!title) throw new Error('Title is required');

	const nextScope = patch.scope !== undefined ? normalizeScope(patch.scope) : existing.scope;
	const nextTeamId =
		nextScope === 'team'
			? patch.teamId !== undefined
				? patch.teamId && patch.teamId > 0
					? patch.teamId
					: null
				: existing.team_id
			: null;
	if (!president && !canManageDecision(v, { scope: nextScope, team_id: nextTeamId })) {
		throw new Error('You can only place decisions under a scope you manage');
	}

	const rule = patch.rule !== undefined ? patch.rule.trim().slice(0, 4000) : existing.rule;
	const rationale = patch.rationale !== undefined ? patch.rationale.trim().slice(0, 4000) : existing.rationale;
	const ownerId = patch.ownerId !== undefined ? (patch.ownerId && patch.ownerId > 0 ? patch.ownerId : null) : existing.owner_id;
	const decidedOn = patch.decidedOn !== undefined ? cleanDate(patch.decidedOn) : existing.decided_on;
	const reviewOn = patch.reviewOn !== undefined ? cleanDate(patch.reviewOn) : existing.review_on;
	const kbSlug = patch.kbSlug !== undefined ? patch.kbSlug.trim().slice(0, 160) : existing.kb_slug;
	const now = nowIso();

	await run(
		db,
		`UPDATE club_decisions
		 SET title = ?, rule = ?, rationale = ?, scope = ?, team_id = ?, owner_id = ?,
		     decided_on = ?, review_on = ?, kb_slug = ?, updated_by = ?, updated_at = ?
		 WHERE id = ?`,
		title,
		rule,
		rationale,
		nextScope,
		nextTeamId,
		ownerId,
		decidedOn,
		reviewOn,
		kbSlug,
		v.id,
		now,
		id
	);
	return (await getDecisionById(db, v, id))!;
}

/**
 * Propose overturning/replacing an existing Active decision (or execute immediately if President chooses direct override).
 */
export async function proposeOrApplyOverturn(
	db: D1Database,
	v: Viewer,
	oldId: number,
	replacement: DecisionWriteInput & { presidentImmediate?: boolean },
	zone = 'America/Chicago'
): Promise<{ newId: number; status: DecisionStatus }> {
	const existing = await getDecisionById(db, v, oldId);
	if (!existing) throw new Error('Decision not found');
	if (!isExec(v) && v.leadOf.size === 0) {
		throw new Error('Only execs and team leads can propose overturning a decision');
	}
	const immediate = !!replacement.presidentImmediate && isPresident(v);
	const created = await createDecision(
		db,
		v,
		{
			...replacement,
			scope: replacement.scope ?? existing.scope,
			teamId: replacement.teamId !== undefined ? replacement.teamId : existing.team_id,
			ownerId: replacement.ownerId ?? existing.owner_id,
			status: immediate ? 'active' : 'proposed',
			decidedHow: immediate ? 'president_override' : '',
			replacesId: oldId,
			creatorVoteReason: replacement.creatorVoteReason ?? ''
		},
		zone
	);
	return { newId: created.id, status: created.status };
}

/**
 * Promotes a revealed live meeting Quick Vote straight into a Decision, copying EVERY member's individual vote & reason
 * into `decision_votes`! Automatically activates if strict majority (>50% Agree) passed (or President overrides); otherwise saves as Proposed.
 */
export async function promoteRoundToDecision(
	db: D1Database,
	v: Viewer,
	meetingId: number,
	roundId: number,
	opts: {
		title?: string;
		rule?: string;
		scope?: DecisionScope;
		teamId?: number | null;
		ownerId?: number | null;
		reviewOn?: string;
		replacesId?: number | null;
		presidentOverride?: boolean;
	} = {},
	zone = 'America/Chicago'
): Promise<{ id: number; status: DecisionStatus; voteSummary: string; hasMajority: boolean }> {
	const round = await first<{ id: number; kind: string; prompt: string; revealed: number }>(
		db,
		'SELECT id, kind, prompt, revealed FROM meeting_rounds WHERE id = ? AND meeting_id = ?',
		roundId,
		meetingId
	);
	if (!round) throw new Error('Live round not found');

	const meeting = await first<{ id: number; all_leads: number; team_id: number | null; team_kind: string | null }>(
		db,
		`SELECT m.id, m.all_leads, m.team_id, t.kind AS team_kind
		 FROM meetings m LEFT JOIN teams t ON t.id = m.team_id
		 WHERE m.id = ?`,
		meetingId
	);
	if (!meeting) throw new Error('Meeting not found');

	const entries = await all<{ member_id: number; name: string; vote: string; body: string; updated_at: string }>(
		db,
		`SELECT e.member_id, m.name, e.vote, e.body, e.updated_at
		 FROM meeting_round_entries e JOIN members m ON m.id = e.member_id
		 WHERE e.round_id = ?
		 ORDER BY e.updated_at`,
		roundId
	);

	// Map Quick Vote choices into individual decision_votes rows.
	const mappedVotes: Array<{ member_id: number; vote: DecisionVoteChoice; reason: string; voted_at: string }> = [];
	for (const e of entries) {
		const mv = normalizeDecisionVote(e.vote);
		if (mv) {
			mappedVotes.push({
				member_id: e.member_id,
				vote: mv,
				reason: e.body.trim().slice(0, 600),
				voted_at: e.updated_at || nowIso()
			});
		}
	}

	const stats = computeVoteStats(mappedVotes);

	let scope: DecisionScope = opts.scope ?? 'club';
	let teamId: number | null = opts.teamId ?? null;
	if (!opts.scope) {
		if (meeting.all_leads) {
			scope = 'club';
			teamId = null;
		} else if (meeting.team_kind === 'exec') {
			scope = 'exec';
			teamId = null;
		} else if (meeting.team_id) {
			scope = 'team';
			teamId = meeting.team_id;
		}
	}

	const president = isPresident(v);
	const canAutoActivate = (stats.hasMajority && canManageDecision(v, { scope, team_id: teamId })) || (president && !!opts.presidentOverride);
	const status: DecisionStatus = canAutoActivate ? 'active' : 'proposed';
	const decidedHow = canAutoActivate ? (stats.hasMajority ? 'majority_vote' : 'president_decision') : '';

	const title = (opts.title?.trim() || round.prompt).slice(0, 200);
	const rule = (opts.rule?.trim() || round.prompt).slice(0, 4000);

	const created = await createDecision(
		db,
		v,
		{
			title,
			rule,
			rationale: '',
			scope,
			teamId,
			status,
			ownerId: opts.ownerId ?? v.id,
			reviewOn: opts.reviewOn,
			sourceMeetingId: meetingId,
			sourceRoundId: roundId,
			voteSummary: stats.summary,
			decidedHow,
			replacesId: opts.replacesId ?? null
		},
		zone
	);

	// Persist every individual member's vote + reason into decision_votes!
	for (const mv of mappedVotes) {
		await run(
			db,
			`INSERT OR REPLACE INTO club_decision_votes (decision_id, member_id, vote, reason, voted_at)
			 VALUES (?, ?, ?, ?, ?)`,
			created.id,
			mv.member_id,
			mv.vote,
			mv.reason,
			mv.voted_at
		);
	}

	return {
		id: created.id,
		status: created.status,
		voteSummary: stats.summary,
		hasMajority: stats.hasMajority
	};
}

/** Hydrates all Decisions linked to a meeting or embedded via data-hub-block="decision" for live inline rendering. */
export async function meetingDecisionBlocks(
	db: D1Database,
	v: Viewer,
	meetingId: number,
	agendaHtml = ''
): Promise<Record<number, LiveDecisionBlock>> {
	const embeddedIds = new Set<number>();
	for (const match of agendaHtml.matchAll(/data-hub-block="decision"[^>]*data-id="(\d+)"|data-id="(\d+)"[^>]*data-hub-block="decision"/gi)) {
		const n = Number(match[1] ?? match[2]);
		if (Number.isInteger(n) && n > 0) embeddedIds.add(n);
	}
	const fromMeeting = await decisionsFromMeeting(db, v, meetingId);
	const byId = new Map<number, DecisionRow>();
	for (const d of fromMeeting) byId.set(d.id, d);
	for (const eid of embeddedIds) {
		if (!byId.has(eid)) {
			const extra = await getDecisionById(db, v, eid);
			if (extra) byId.set(extra.id, extra);
		}
	}
	const out: Record<number, LiveDecisionBlock> = {};
	const pres = isPresident(v);
	await Promise.all(
		[...byId.values()].map(async (d) => {
			const votes = await listDecisionVotes(db, d.id);
			const stats = computeVoteStats(votes);
			const mine = votes.find((row) => row.member_id === v.id) ?? null;
			out[d.id] = {
				id: d.id,
				title: d.title,
				rule: d.rule,
				scope: d.scope,
				scopeLabel: scopeLabel(d),
				status: d.status,
				decidedHow: d.decided_how,
				ownerName: d.owner_name ?? '',
				stats,
				myVote: mine ? { vote: mine.vote, reason: mine.reason } : null,
				votes: votes.map((row) => ({
					id: row.id,
					memberId: row.member_id,
					name: row.member_name,
					vote: row.vote,
					reason: row.reason
				})),
				canVote: canVoteOnDecision(v, d) && d.status !== 'superseded' && d.status !== 'retired',
				canManage: canManageDecision(v, d),
				isPresident: pres
			};
		})
	);
	return out;
}
