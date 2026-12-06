import { error, json } from '@sveltejs/kit';
import { normalizeScope, type DecisionScope } from '$lib/decisions';
import { canEditMeeting } from '$lib/perm';
import { promoteRoundToDecision } from '$lib/server/decisions';
import { loadMeeting } from '$lib/server/meeting-access';
import {
	adjustMeetingTimer,
	clearMeetingTimer,
	closeMeetingRound,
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

export const GET: RequestHandler = async ({ params, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const snap = await getMeetingLiveSnapshot(env.DB, m.id, v.id, canManageLive(v, m));
	return json(snap, { headers: { 'cache-control': 'no-store' } });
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
		'round_promote_decision'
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
			default:
				return json({ error: 'Unknown action' }, { status: 400 });
		}
	} catch (e) {
		return json({ error: e instanceof Error ? e.message : 'Action failed' }, { status: 400 });
	}

	const snap = await getMeetingLiveSnapshot(env.DB, m.id, v.id, canManage);
	return json(snap, { headers: { 'cache-control': 'no-store' } });
};
