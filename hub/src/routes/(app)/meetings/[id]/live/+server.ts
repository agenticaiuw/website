import { error, json } from '@sveltejs/kit';
import { normalizeScope, type DecisionScope } from '$lib/decisions';
import { canEditMeeting } from '$lib/perm';
import { all } from '$lib/server/db';
import {
	castDecisionVote,
	confirmDecision,
	createDecision,
	meetingDecisionBlocks,
	promoteRoundToDecision,
	retireOrVetoDecision
} from '$lib/server/decisions';
import { loadMeeting } from '$lib/server/meeting-access';
import {
	adjustMeetingTimer,
	clearMeetingTimer,
	closeMeetingRound,
	createEmbeddedAsk,
	getMeetingLiveSnapshot,
	pauseMeetingTimer,
	reopenMeetingRound,
	resumeMeetingTimer,
	revealMeetingRound,
	startMeetingRound,
	startMeetingTimer,
	submitRoundEntry,
	toggleRoundEntryUpvote
} from '$lib/server/meeting-live';
import type { MeetingRow, Viewer } from '$lib/types';
import type { RequestHandler } from './$types';

/** Execs, hosts, meeting editors, and team leads can run the optional timer & live rounds (e.g. an appointed timekeeper). */
function canManageLive(v: Viewer, m: MeetingRow): boolean {
	return canEditMeeting(v, m) || v.id === m.host_id || v.id === m.cohost_id || v.leadOf.size > 0;
}

async function loadLiveExtras(db: D1Database, m: MeetingRow) {
	const [updates, attRows] = await Promise.all([
		all<{ member_id: number; name: string; body: string; updated_at: string }>(
			db,
			'SELECT u.member_id, mb.name, u.body, u.updated_at FROM meeting_updates u JOIN members mb ON mb.id = u.member_id WHERE u.meeting_id = ? ORDER BY u.updated_at',
			m.id
		).catch(() => []),
		all<{ member_id: number; status: string }>(
			db,
			'SELECT member_id, status FROM attendance WHERE meeting_id = ?',
			m.id
		).catch(() => [])
	]);
	const attendanceById: Record<number, string | null> = {};
	for (const r of attRows) attendanceById[r.member_id] = r.status;
	return { updates, agenda: m.agenda, attendanceById };
}

export const GET: RequestHandler = async ({ params, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const [snap, decisionsById, extras] = await Promise.all([
		getMeetingLiveSnapshot(env.DB, m.id, v.id, canManageLive(v, m)),
		meetingDecisionBlocks(env.DB, v, m.id, m.agenda),
		loadLiveExtras(env.DB, m)
	]);
	return json({ ...snap, decisionsById, ...extras }, { headers: { 'cache-control': 'no-store' } });
};

export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const canManage = canManageLive(v, m);
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const action = typeof body?.action === 'string' ? body.action : '';
	if (!action) return json({ error: 'Missing action' }, { status: 400 });

	const managerOnly = new Set([
		'timer_start',
		'timer_pause',
		'timer_resume',
		'timer_add',
		'timer_clear',
		'round_start',
		'round_reveal',
		'round_close',
		'round_reopen',
		'round_promote_decision',
		'ask_create',
		'decision_create',
		'decision_confirm',
		'decision_retire'
	]);
	if (managerOnly.has(action) && !canManage) {
		return json({ error: 'Only hosts, execs, or leads can control the timer and live rounds.' }, { status: 403 });
	}

	try {
		switch (action) {
			case 'timer_start':
				await startMeetingTimer(env.DB, m.id, Number(body?.durationSec ?? 300), String(body?.label ?? ''));
				break;
			case 'timer_pause':
				await pauseMeetingTimer(env.DB, m.id);
				break;
			case 'timer_resume':
				await resumeMeetingTimer(env.DB, m.id);
				break;
			case 'timer_add':
				await adjustMeetingTimer(env.DB, m.id, Number(body?.deltaSec ?? 60));
				break;
			case 'timer_clear':
				await clearMeetingTimer(env.DB, m.id);
				break;
			case 'round_start': {
				const kind = body?.kind === 'vote' ? 'vote' : 'input';
				const prompt = String(body?.prompt ?? '');
				const timerSec = Number(body?.timerSec ?? 0);
				await startMeetingRound(env.DB, m.id, v.id, kind, prompt, Number.isFinite(timerSec) ? timerSec : 0);
				break;
			}
			case 'round_reveal':
				await revealMeetingRound(env.DB, m.id, Number(body?.roundId ?? 0));
				break;
			case 'round_close':
				await closeMeetingRound(env.DB, m.id, Number(body?.roundId ?? 0));
				break;
			case 'round_reopen':
				await reopenMeetingRound(env.DB, m.id, Number(body?.roundId ?? 0));
				break;
			case 'round_promote_decision': {
				const rawScope = typeof body?.scope === 'string' && body.scope.trim() ? normalizeScope(body.scope) : undefined;
				const teamId = Number(body?.teamId ?? 0) || undefined;
				const promoted = await promoteRoundToDecision(
					env.DB,
					v,
					m.id,
					Number(body?.roundId ?? 0),
					{
						title: typeof body?.title === 'string' ? body.title : undefined,
						rule: typeof body?.rule === 'string' ? body.rule : undefined,
						scope: rawScope as DecisionScope | undefined,
						teamId,
						presidentOverride: !!body?.presidentOverride
					},
					env.TIMEZONE
				);
				const snap = await getMeetingLiveSnapshot(env.DB, m.id, v.id, canManage);
				return json({ ...snap, promotedDecision: promoted }, { headers: { 'cache-control': 'no-store' } });
			}
			case 'entry_submit':
				await submitRoundEntry(env.DB, m.id, Number(body?.roundId ?? 0), v.id, String(body?.vote ?? ''), String(body?.body ?? ''));
				break;
			case 'entry_upvote':
				await toggleRoundEntryUpvote(env.DB, m.id, Number(body?.entryId ?? 0), v.id);
				break;
			case 'ask_create': {
				const createdId = await createEmbeddedAsk(env.DB, m.id, v.id, String(body?.prompt ?? ''));
				const [snap, decisionsById] = await Promise.all([
					getMeetingLiveSnapshot(env.DB, m.id, v.id, canManage),
					meetingDecisionBlocks(env.DB, v, m.id, m.agenda)
				]);
				return json({ ...snap, decisionsById, createdId }, { headers: { 'cache-control': 'no-store' } });
			}
			case 'decision_create': {
				const rawScope = typeof body?.scope === 'string' && body.scope.trim() ? normalizeScope(body.scope) : null;
				const scope: DecisionScope = rawScope ?? (m.all_leads ? 'club' : m.team_id ? 'team' : 'club');
				const teamId = scope === 'team' ? (Number(body?.teamId ?? 0) || m.team_id || null) : null;
				const created = await createDecision(
					env.DB,
					v,
					{
						title: String(body?.title ?? ''),
						rule: String(body?.rule ?? body?.title ?? ''),
						scope,
						teamId,
						status: 'proposed',
						sourceMeetingId: m.id
					},
					env.TIMEZONE
				);
				const [snap, decisionsById] = await Promise.all([
					getMeetingLiveSnapshot(env.DB, m.id, v.id, canManage),
					meetingDecisionBlocks(env.DB, v, m.id, `${m.agenda} data-hub-block="decision" data-id="${created.id}"`)
				]);
				return json({ ...snap, decisionsById, createdId: created.id }, { headers: { 'cache-control': 'no-store' } });
			}
			case 'decision_vote':
				await castDecisionVote(env.DB, v, Number(body?.decisionId ?? 0), String(body?.vote ?? ''), String(body?.reason ?? ''));
				break;
			case 'decision_confirm':
				await confirmDecision(env.DB, v, Number(body?.decisionId ?? 0), env.TIMEZONE);
				break;
			case 'decision_retire':
				await retireOrVetoDecision(env.DB, v, Number(body?.decisionId ?? 0), String(body?.note ?? ''));
				break;
			default:
				return json({ error: 'Unknown action' }, { status: 400 });
		}
	} catch (e) {
		return json({ error: e instanceof Error ? e.message : 'Action failed' }, { status: 400 });
	}

	const [snap, decisionsById, extras] = await Promise.all([
		getMeetingLiveSnapshot(env.DB, m.id, v.id, canManage),
		meetingDecisionBlocks(env.DB, v, m.id, m.agenda),
		loadLiveExtras(env.DB, m)
	]);
	return json({ ...snap, decisionsById, ...extras }, { headers: { 'cache-control': 'no-store' } });
};
