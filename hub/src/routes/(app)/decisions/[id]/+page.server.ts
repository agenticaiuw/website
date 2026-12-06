import { error, fail, redirect } from '@sveltejs/kit';
import {
	canCreateAnyDecision,
	canManageDecision,
	canVoteOnDecision,
	computeVoteStats,
	isPresident,
	normalizeScope
} from '$lib/decisions';
import { isExec } from '$lib/perm';
import { backlinksFor } from '$lib/server/backlinks';
import { all } from '$lib/server/db';
import {
	castDecisionVote,
	confirmDecision,
	getDecisionById,
	listDecisionsSupersededBy,
	listDecisionVotes,
	listPendingOverturns,
	proposeOrApplyOverturn,
	retireOrVetoDecision,
	updateDecision
} from '$lib/server/decisions';
import { id, readForm, str } from '$lib/server/form';
import { clubNow } from '$lib/server/meeting-content';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals: { env, viewer: v } }) => {
	const decisionId = id(params.id);
	const decision = await getDecisionById(env.DB, v, decisionId);
	if (!decision) error(404, 'Not found');

	const { date: today } = clubNow(env.TIMEZONE);
	const [votes, replacedDecisions, pendingOverturns, backlinks, teams, people] = await Promise.all([
		listDecisionVotes(env.DB, decision.id),
		listDecisionsSupersededBy(env.DB, v, decision.id),
		listPendingOverturns(env.DB, v, decision.id),
		backlinksFor(env.DB, v, `/decisions/${decision.id}`),
		all<{ id: number; name: string; kind: string }>(
			env.DB,
			`SELECT id, name, kind FROM teams WHERE archived = 0 ${isExec(v) ? '' : "AND kind = 'project'"} ORDER BY kind = 'exec' DESC, name COLLATE NOCASE`
		),
		all<{ id: number; name: string }>(env.DB, 'SELECT id, name FROM members WHERE active = 1 ORDER BY name COLLATE NOCASE')
	]);

	const stats = computeVoteStats(votes);
	const myVote = votes.find((row) => row.member_id === v.id) ?? null;

	return {
		title: decision.title,
		active: 'decisions' as const,
		today,
		decision,
		votes,
		stats,
		myVote,
		replacedDecisions,
		pendingOverturns,
		backlinks,
		teams,
		people,
		canVote: canVoteOnDecision(v, decision) && decision.status !== 'superseded' && decision.status !== 'retired',
		canManage: canManageDecision(v, decision),
		canOverturnPropose: canCreateAnyDecision(v) && decision.status === 'active',
		isPresident: isPresident(v),
		isExec: isExec(v)
	};
};

export const actions: Actions = {
	vote: async ({ params, request, locals: { env, viewer: v } }) => {
		const decisionId = id(params.id);
		const form = await readForm(request);
		try {
			await castDecisionVote(env.DB, v, decisionId, str(form.vote, 20), str(form.reason, 600));
			redirect(303, `/decisions/${decisionId}?ok=saved`);
		} catch (e) {
			if (e && typeof e === 'object' && 'status' in e && 'location' in e) throw e;
			return fail(400, { error: e instanceof Error ? e.message : 'Could not save vote.' });
		}
	},

	confirm: async ({ params, locals: { env, viewer: v } }) => {
		const decisionId = id(params.id);
		try {
			await confirmDecision(env.DB, v, decisionId, env.TIMEZONE);
			redirect(303, `/decisions/${decisionId}?ok=saved`);
		} catch (e) {
			if (e && typeof e === 'object' && 'status' in e && 'location' in e) throw e;
			return fail(400, { error: e instanceof Error ? e.message : 'Could not confirm decision.' });
		}
	},

	retire: async ({ params, request, locals: { env, viewer: v } }) => {
		const decisionId = id(params.id);
		const form = await readForm(request);
		try {
			await retireOrVetoDecision(env.DB, v, decisionId, str(form.note, 500));
			redirect(303, `/decisions/${decisionId}?ok=saved`);
		} catch (e) {
			if (e && typeof e === 'object' && 'status' in e && 'location' in e) throw e;
			return fail(400, { error: e instanceof Error ? e.message : 'Could not update decision.' });
		}
	},

	edit: async ({ params, request, locals: { env, viewer: v } }) => {
		const decisionId = id(params.id);
		const form = await readForm(request);
		const scope = normalizeScope(form.scope);
		try {
			await updateDecision(
				env.DB,
				v,
				decisionId,
				{
					title: str(form.title, 200),
					rule: str(form.rule, 4000),
					rationale: str(form.rationale, 4000),
					scope,
					teamId: scope === 'team' ? id(form.team_id) : null,
					ownerId: id(form.owner_id),
					reviewOn: str(form.review_on, 20),
					kbSlug: str(form.kb_slug, 160)
				},
				env.TIMEZONE
			);
			redirect(303, `/decisions/${decisionId}?ok=saved`);
		} catch (e) {
			if (e && typeof e === 'object' && 'status' in e && 'location' in e) throw e;
			return fail(400, { error: e instanceof Error ? e.message : 'Could not save edits.' });
		}
	},

	overturn: async ({ params, request, locals: { env, viewer: v } }) => {
		const oldId = id(params.id);
		const form = await readForm(request);
		const title = str(form.title, 200);
		if (!title) return fail(400, { error: 'Enter a title for the replacement decision.' });
		try {
			const res = await proposeOrApplyOverturn(
				env.DB,
				v,
				oldId,
				{
					title,
					rule: str(form.rule, 4000),
					rationale: str(form.rationale, 4000),
					reviewOn: str(form.review_on, 20),
					creatorVoteReason: str(form.vote_reason, 500),
					presidentImmediate: str(form.president_immediate) === '1'
				},
				env.TIMEZONE
			);
			redirect(303, `/decisions/${res.newId}?ok=saved`);
		} catch (e) {
			if (e && typeof e === 'object' && 'status' in e && 'location' in e) throw e;
			return fail(400, { error: e instanceof Error ? e.message : 'Could not create replacement proposal.' });
		}
	}
};
