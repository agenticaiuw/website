import { fail, redirect } from '@sveltejs/kit';
import {
	canCreateAnyDecision,
	isPresident,
	normalizeScope,
	type DecisionScope,
	type DecisionStatus
} from '$lib/decisions';
import { isExec } from '$lib/perm';
import { all } from '$lib/server/db';
import { createDecision, listVisibleDecisions } from '$lib/server/decisions';
import { id, readForm, str } from '$lib/server/form';
import { clubNow } from '$lib/server/meetings';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, locals: { env, viewer: v } }) => {
	const db = env.DB;
	const { date: today } = clubNow(env.TIMEZONE);
	const rawTab = (url.searchParams.get('status') ?? 'active').trim().toLowerCase();
	const statusTab: 'active' | 'proposed' | 'past' =
		rawTab === 'proposed' || rawTab === 'past' ? rawTab : 'active';
	const rawScope = (url.searchParams.get('scope') ?? 'all').trim().toLowerCase();
	const scopeFilter: DecisionScope | 'all' =
		rawScope === 'club' || rawScope === 'all_leads' || rawScope === 'exec' || rawScope === 'team' ? rawScope : 'all';
	const teamFilter = id(url.searchParams.get('team'));

	const [allVisible, teams, people] = await Promise.all([
		listVisibleDecisions(db, v, { status: 'all', limit: 200 }),
		all<{ id: number; name: string; kind: string }>(
			db,
			`SELECT id, name, kind FROM teams WHERE archived = 0 ${isExec(v) ? '' : "AND kind = 'project'"} ORDER BY kind = 'exec' DESC, name COLLATE NOCASE`
		),
		all<{ id: number; name: string }>(
			db,
			'SELECT id, name FROM members WHERE active = 1 ORDER BY name COLLATE NOCASE'
		)
	]);

	const counts = {
		active: allVisible.filter((d) => d.status === 'active').length,
		proposed: allVisible.filter((d) => d.status === 'proposed').length,
		past: allVisible.filter((d) => d.status === 'rejected' || d.status === 'superseded' || d.status === 'retired').length
	};

	const filtered = allVisible.filter((d) => {
		if (statusTab === 'past') {
			if (d.status !== 'rejected' && d.status !== 'superseded' && d.status !== 'retired') return false;
		} else if (d.status !== statusTab) {
			return false;
		}
		if (scopeFilter !== 'all' && d.scope !== scopeFilter) return false;
		if (teamFilter && d.team_id !== teamFilter) return false;
		return true;
	});

	const prefillTeam = id(url.searchParams.get('new_team'));
	const openNew = url.searchParams.get('new') === '1' || !!prefillTeam;

	return {
		title: 'Decisions',
		active: 'decisions' as const,
		today,
		statusTab,
		scopeFilter,
		teamFilter,
		counts,
		decisions: filtered,
		teams,
		people,
		canCreate: canCreateAnyDecision(v),
		isPresident: isPresident(v),
		isExec: isExec(v),
		leadTeamIds: [...v.leadOf],
		prefillTeam,
		openNew
	};
};

export const actions: Actions = {
	create: async ({ request, locals: { env, viewer: v } }) => {
		if (!canCreateAnyDecision(v)) return fail(403, { error: 'Only execs and team leads can propose decisions.' });
		const form = await readForm(request);
		const title = str(form.title, 200);
		if (!title) return fail(400, { error: 'Enter a short title for the decision.' });
		const rule = str(form.rule, 4000);
		const rationale = str(form.rationale, 4000);
		const scope = normalizeScope(form.scope);
		const teamId = scope === 'team' ? id(form.team_id) : null;
		const ownerId = id(form.owner_id) || v.id;
		const reviewOn = str(form.review_on, 20);
		const presidentImmediate = str(form.president_immediate) === '1' && isPresident(v);
		const status: DecisionStatus = presidentImmediate ? 'active' : 'proposed';

		try {
			const created = await createDecision(
				env.DB,
				v,
				{
					title,
					rule,
					rationale,
					scope,
					teamId,
					status,
					ownerId,
					reviewOn,
					decidedHow: presidentImmediate ? 'president_decision' : '',
					creatorVoteReason: str(form.vote_reason, 500)
				},
				env.TIMEZONE
			);
			redirect(303, `/decisions/${created.id}?ok=saved`);
		} catch (e) {
			if (e && typeof e === 'object' && 'status' in e && 'location' in e) throw e;
			return fail(400, { error: e instanceof Error ? e.message : 'Could not create decision.' });
		}
	}
};
