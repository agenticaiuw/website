import { redirect } from '@sveltejs/kit';
import { todayIn } from '$lib/dates';
import { canRunBusiness, isExec, isOwner } from '$lib/perm';
import { all, memberById, run, teams } from '$lib/server/db';
import { id, isEmail, readForm, str } from '$lib/server/form';
import { saveStandalonePublicField, standalonePublicField } from '$lib/server/knowledge-public';
import { liveValues } from '$lib/server/website';
import { addPerson, addToTeam, BOARD_SQL, boardPerson, type BoardRow } from '$lib/server/teams';
import { canManageRoles } from '$lib/server/form';
import { notifyTeamAdded } from '$lib/server/reminders';
import type { BoardPerson } from '$lib/ui';
import type { Actions, PageServerLoad } from './$types';

const leaderTier = (r: Pick<BoardPerson, 'is_owner' | 'role' | 'is_lead'>) => (r.is_owner ? 0 : r.role === 'exec' ? 1 : r.is_lead ? 2 : 3);
const execOrder = (r: Pick<BoardPerson, 'role' | 'title'>) => (r.role === 'exec' && /vice president/i.test(r.title) ? 0 : 1);

export const load: PageServerLoad = async ({ url, locals: { env, viewer: v } }) => {
	const today = todayIn(env.TIMEZONE);
	const showInactive = url.searchParams.get('inactive') === '1';
	const exec = isExec(v);
	const business = canRunBusiness(v);
	const [rows, teamList, boardField, live] = await Promise.all([
		all<BoardRow>(env.DB, `${BOARD_SQL} ${showInactive ? '' : 'WHERE m.active = 1'} ORDER BY m.name COLLATE NOCASE`, today),
		teams(env.DB),
		business ? standalonePublicField(env.DB, 'board', true) : Promise.resolve(null),
		business ? liveValues(env.DB) : Promise.resolve({})
	]);
	const people = rows.map(boardPerson).sort(
		(a, b) =>
			leaderTier(a) - leaderTier(b) ||
			(leaderTier(a) === 1 ? execOrder(a) - execOrder(b) : 0) ||
			(exec && leaderTier(a) === 3 ? b.overdue - a.overdue || b.open - a.open : 0) ||
			a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
	);
	const visibleTeams = (exec ? teamList : teamList.filter((t) => t.kind !== 'exec')).map(({ id, name }) => ({ id, name }));
	const base = { title: 'People', active: 'people' as const, showInactive, boardField, live, teams: visibleTeams };
	if (!exec) {
		return {
			...base,
			exec: false as const,
			roster: people.map((r) => ({
				id: r.id,
				name: r.name,
				title: r.title,
				role: r.role,
				is_owner: r.is_owner,
				is_lead: r.is_lead,
				major: r.major,
				team_names: r.team_names,
				team_roles: (r.team_roles ?? []).filter((t) => t.team_kind !== 'exec')
			}))
		};
	}
	return { ...base, exec: true as const, rows: people };
};

export const actions: Actions = {
	publicFields: ({ request, locals: { env, viewer } }) => saveStandalonePublicField(request, env, viewer, 'board', '/people'),
	editTitles: async ({ request, locals: { env, viewer: v } }) => {
		if (!isExec(v)) redirect(303, '/?error=forbidden');
		const form = await readForm(request);
		const memberId = id(form.member_id);
		const person = memberId ? await memberById(env.DB, memberId) : null;
		if (!person) redirect(303, '/people?error=missing');
		if (isOwner(person) && !isOwner(v)) redirect(303, '/people?error=owner');
		const clubTitle = str(form.title, 80);
		const stmts: D1PreparedStatement[] = [
			env.DB.prepare('UPDATE members SET title = ? WHERE id = ?').bind(clubTitle, person.id)
		];
		const memberships = await all<{ team_id: number; kind: string }>(
			env.DB,
			'SELECT x.team_id, t.kind FROM team_members x JOIN teams t ON t.id = x.team_id WHERE x.member_id = ? AND t.archived = 0',
			person.id
		);
		for (const tm of memberships) {
			const titleKey = `team_title_${tm.team_id}`;
			if (form[titleKey] !== undefined) {
				const tTitle = str(form[titleKey], 80);
				if (person.role !== 'exec' && tm.kind !== 'exec' && form[`team_lead_present_${tm.team_id}`] === '1') {
					const isLead = str(form[`team_lead_${tm.team_id}`]) === '1' ? 1 : 0;
					stmts.push(env.DB.prepare('UPDATE team_members SET title = ?, is_lead = ? WHERE team_id = ? AND member_id = ?').bind(tTitle, isLead, tm.team_id, person.id));
				} else {
					stmts.push(env.DB.prepare('UPDATE team_members SET title = ? WHERE team_id = ? AND member_id = ?').bind(tTitle, tm.team_id, person.id));
				}
			}
		}
		await env.DB.batch(stmts);
		redirect(303, '/people?ok=saved');
	},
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
