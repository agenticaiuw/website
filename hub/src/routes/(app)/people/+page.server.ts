import { todayIn } from '$lib/dates';
import { all, teams } from '$lib/server/db';
import { knowledgeSources, saveStandalonePublicField, standalonePublicField } from '$lib/server/knowledge-public';
import { liveValues } from '$lib/server/live';
import { BOARD_SQL, boardPerson, type BoardRow } from '$lib/server/people';
import { canRunBusiness, isExec } from '$lib/perm';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, locals: { env, viewer: v } }) => {
	const today = todayIn(env.TIMEZONE);
	const showInactive = url.searchParams.get('inactive') === '1';
	const exec = isExec(v);
	const business = canRunBusiness(v);
	const [rows, teamList, boardField, sources, live] = await Promise.all([
		all<BoardRow>(env.DB, `${BOARD_SQL} ${showInactive ? '' : 'WHERE m.active = 1'} ORDER BY ${exec ? 'overdue DESC, open DESC, ' : ''}m.name COLLATE NOCASE`, today),
		teams(env.DB),
		business ? standalonePublicField(env.DB, 'board', true) : Promise.resolve(null),
		business ? knowledgeSources(env.DB) : Promise.resolve({}),
		business ? liveValues(env.DB) : Promise.resolve({})
	]);
	const visibleTeams = (exec ? teamList : teamList.filter((t) => t.kind !== 'exec')).map(({ id, name }) => ({ id, name }));
	const base = { title: 'People', active: 'people' as const, showInactive, boardField, sources, live, teams: visibleTeams };
	// Members see the roster only: names, titles, majors and teams, no emails or stats.
	if (!exec) return { ...base, exec: false as const, roster: rows.map((r) => ({ id: r.id, name: r.name, title: r.title, role: r.role, major: r.major, team_names: r.team_names })) };
	return { ...base, exec: true as const, rows: rows.map(boardPerson) };
};

export const actions: Actions = {
	publicFields: ({ request, locals: { env, viewer } }) => saveStandalonePublicField(request, env, viewer, 'board', '/people')
};
