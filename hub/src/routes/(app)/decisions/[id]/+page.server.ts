import { error, fail, redirect } from '@sveltejs/kit';
import { canCreateAnyDecision, canManageDecision, canVoteOnDecision, computeVoteStats, decodeDecisionTarget, isActiveDecision, isPastDecision, isPresident, normalizeScope } from '$lib/decisions';
import { isExec } from '$lib/perm';
import { backlinksFor } from '$lib/server/knowledge';
import { all } from '$lib/server/db';
import {
	castDecisionVote,
	confirmDecision,
	getDecisionById,
	listDecisionsSupersededBy,
	listDecisionVotes,
	listPendingOverturns,
	proposeOrApplyOverturn,
	rejectDecision,
	retireOrVetoDecision,
	updateDecision
} from '$lib/server/decisions';
import { id, readForm, str } from '$lib/server/form';
import { addComment, deleteComment, listComments } from '$lib/server/integrations';
import { clubNow } from '$lib/server/meetings';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals: { env, viewer: v } }) => {
	const decisionId = id(params.id) ?? 0;
	const decision = await getDecisionById(env.DB, v, decisionId);
	if (!decision) error(404, 'Not found');

	const { date: today } = clubNow(env.TIMEZONE);
	const [votes, replacedDecisions, pendingOverturns, backlinks, teams, people, comments] = await Promise.all([
		listDecisionVotes(env.DB, decision.id),
		listDecisionsSupersededBy(env.DB, v, decision.id),
		listPendingOverturns(env.DB, v, decision.id),
		backlinksFor(env.DB, v, `/decisions/${decision.id}`),
		all<{ id: number; name: string; kind: string }>(env.DB, `SELECT id, name, kind FROM teams WHERE archived = 0 ${isExec(v) ? '' : "AND kind = 'project'"} ORDER BY kind = 'exec' DESC, name COLLATE NOCASE`),
		all<{ id: number; name: string }>(env.DB, 'SELECT id, name FROM members WHERE active = 1 ORDER BY name COLLATE NOCASE'),
		listComments(env.DB, 'decision', decision.id).catch(() => [])
	]);

	return {
		title: decision.title,
		active: 'handbook' as const,
		today,
		timeZone: env.TIMEZONE,
		decision,
		votes,
		comments,
		stats: computeVoteStats(votes),
		myVote: votes.find((row) => row.member_id === v.id) ?? null,
		replacedDecisions,
		pendingOverturns,
		backlinks,
		teams,
		people,
		canVote: canVoteOnDecision(v, decision) && !isPastDecision(decision.status),
		canManage: canManageDecision(v, decision),
		canOverturnPropose: canCreateAnyDecision(v) && isActiveDecision(decision.status),
		isPresident: isPresident(v),
		isExec: isExec(v)
	};
};

async function runAction(idVal: number, fn: () => Promise<string | void>) {
	try {
		const dest = await fn();
		redirect(303, dest || `/decisions/${idVal}?ok=saved`);
	} catch (e) {
		if (e && typeof e === 'object' && 'status' in e && 'location' in e) throw e;
		return fail(400, { error: e instanceof Error ? e.message : 'Action failed.' });
	}
}

export const actions: Actions = {
	vote: async ({ params, request, locals: { env, viewer: v } }) => {
		const did = id(params.id) ?? 0;
		const form = await readForm(request);
		return runAction(did, async () => { await castDecisionVote(env.DB, v, did, str(form.vote, 20), str(form.reason, 600)); });
	},
	confirm: ({ params, locals: { env, viewer: v } }) => {
		const did = id(params.id) ?? 0;
		return runAction(did, async () => { await confirmDecision(env.DB, v, did, env.TIMEZONE); });
	},
	reject: ({ params, locals: { env, viewer: v } }) => {
		const did = id(params.id) ?? 0;
		return runAction(did, async () => { await rejectDecision(env.DB, v, did, env.TIMEZONE); });
	},
	retire: async ({ params, request, locals: { env, viewer: v } }) => {
		const did = id(params.id) ?? 0;
		const form = await readForm(request);
		return runAction(did, async () => { await retireOrVetoDecision(env.DB, v, did, str(form.note, 500)); });
	},
	edit: async ({ params, request, locals: { env, viewer: v } }) => {
		const did = id(params.id) ?? 0;
		const form = await readForm(request);
		const parsed = str(form.target) ? decodeDecisionTarget(form.target) : { scope: normalizeScope(form.scope), teamId: id(form.team_id) };
		return runAction(did, async () => {
			await updateDecision(env.DB, v, did, {
				title: str(form.title, 600),
				rule: str(form.rule, 4000),
				rationale: str(form.rationale, 4000),
				scope: parsed.scope,
				teamId: parsed.scope === 'team' ? parsed.teamId : null,
				ownerId: id(form.owner_id),
				reviewOn: str(form.review_on, 20),
				kbSlug: str(form.kb_slug, 160)
			});
		});
	},
	overturn: async ({ params, request, locals: { env, viewer: v } }) => {
		const oldId = id(params.id) ?? 0;
		const form = await readForm(request);
		const title = str(form.title, 600);
		if (!title) return fail(400, { error: 'Enter a title for the replacement decision.' });
		return runAction(oldId, async () => {
			const res = await proposeOrApplyOverturn(env.DB, v, oldId, {
				title,
				rule: str(form.rule, 4000),
				rationale: str(form.rationale, 4000),
				reviewOn: str(form.review_on, 20),
				creatorVoteReason: str(form.vote_reason, 500),
				presidentImmediate: str(form.president_immediate) === '1'
			}, env.TIMEZONE);
			return `/decisions/${res.newId}?ok=saved`;
		});
	},
	comment: async ({ params, request, locals: { env, viewer: v } }) => {
		const did = id(params.id) ?? 0;
		if (!(await getDecisionById(env.DB, v, did))) error(404, 'Not found');
		const body = str((await readForm(request)).body, 5000);
		if (!body) redirect(303, `/decisions/${did}?error=missing`);
		await addComment(env.DB, v, 'decision', did, body);
		redirect(303, `/decisions/${did}?ok=commented`);
	},
	deleteComment: async ({ params, request, locals: { env, viewer: v } }) => {
		const did = id(params.id) ?? 0;
		const cid = id((await readForm(request)).comment_id) ?? 0;
		if (cid) await deleteComment(env.DB, v, cid).catch(() => {});
		redirect(303, `/decisions/${did}?ok=deleted`);
	}
};
