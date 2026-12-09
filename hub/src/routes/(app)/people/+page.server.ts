import { redirect } from '@sveltejs/kit';
import { todayIn } from '$lib/dates';
import { canRunBusiness, isExec } from '$lib/perm';
import { all, teams } from '$lib/server/db';
import { id, isEmail, readForm, str } from '$lib/server/form';
import { saveStandalonePublicField, standalonePublicField } from '$lib/server/knowledge-public';
import { liveValues } from '$lib/server/website';
import { addPerson, addToTeam, BOARD_SQL, boardPerson, type BoardRow } from '$lib/server/teams';
import { canManageRoles } from '$lib/server/form';
import { notifyTeamAdded } from '$lib/server/reminders';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, locals: { env, viewer: v } }) => {
	const today = todayIn(env.TIMEZONE);
	const showInactive = url.searchParams.get('inactive') === '1';
	const exec = isExec(v);
	const business = canRunBusiness(v);
	const [rows, teamList, boardField, live] = await Promise.all([
		all<BoardRow>(env.DB, `${BOARD_SQL} ${showInactive ? '' : 'WHERE m.active = 1'} ORDER BY ${exec ? 'overdue DESC, open DESC, ' : ''}m.name COLLATE NOCASE`, today),
		teams(env.DB),
		business ? standalonePublicField(env.DB, 'board', true) : Promise.resolve(null),
		business ? liveValues(env.DB) : Promise.resolve({})
	]);
	const visibleTeams = (exec ? teamList : teamList.filter((t) => t.kind !== 'exec')).map(({ id, name }) => ({ id, name }));
	const base = { title: 'People', active: 'people' as const, showInactive, boardField, live, teams: visibleTeams };
	if (!exec) return { ...base, exec: false as const, roster: rows.map((r) => ({ id: r.id, name: r.name, title: r.title, role: r.role, major: r.major, team_names: r.team_names })) };
	return { ...base, exec: true as const, rows: rows.map(boardPerson) };
};

export const actions: Actions = {
	publicFields: ({ request, locals: { env, viewer } }) => saveStandalonePublicField(request, env, viewer, 'board', '/people'),
	add: async ({ request, locals: { env, viewer: v } }) => {
		if (!isExec(v)) redirect(303, '/?error=forbidden');
		const form = await readForm(request);
		const memberId = await addPerson(env.DB, str(form.name), str(form.email));
		if (!memberId) redirect(303, str(form.name) && str(form.email) ? '/people?error=email' : '/people?error=missing');
		const teamId = id(form.team);
		if (teamId && (await addToTeam(env.DB, teamId, memberId))) await notifyTeamAdded(env, v, teamId, memberId);
		redirect(303, '/people?ok=imported');
	},
	import: async ({ request, locals: { env, viewer: v } }) => {
		if (!isExec(v)) redirect(303, '/?error=forbidden');
		const rolesOk = await canManageRoles(env.DB, v);
		const lines = str((await readForm(request)).lines, 50_000).split(/\r?\n/);
		const stmts: D1PreparedStatement[] = [];
		for (const line of lines) {
			const [name, email, role] = line.split(/[,\t]/).map((s) => s.trim());
			if (!name || !email || !isEmail(email)) continue;
			const isExecRow = rolesOk && /^exec/i.test(role ?? '');
			stmts.push(
				env.DB.prepare(
					`INSERT INTO members (name, email, role) VALUES (?, ?, ?)
					 ON CONFLICT(email) DO UPDATE SET name = excluded.name, active = 1${isExecRow ? ", role = 'exec'" : ''}
					 WHERE members.is_owner = 0`
				).bind(name.slice(0, 100), email.toLowerCase().slice(0, 200), isExecRow ? 'exec' : 'member')
			);
		}
		if (stmts.length) await env.DB.batch(stmts);
		redirect(303, stmts.length ? '/people?ok=imported' : '/people?error=missing');
	}
};
