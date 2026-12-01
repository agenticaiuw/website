import { redirect } from '@sveltejs/kit';
import { first } from '$lib/server/db';
import { id, readForm, str } from '$lib/server/form';
import { addPerson, addToTeam, teamBack } from '$lib/server/people';
import { isExec } from '$lib/perm';
import { notifyTeamAdded } from '$lib/server/reminders';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const teamId = id(params.id);
	const team = teamId ? await first<{ id: number; kind: 'exec' | 'project'; archived: number }>(env.DB, 'SELECT id, kind, archived FROM teams WHERE id = ?', teamId) : null;
	const canAdd = !!team && !team.archived && (isExec(v) || (team.kind === 'project' && v.leadOf.has(team.id)));
	if (!canAdd) redirect(303, '/?error=forbidden');
	const form = await readForm(request);
	const errTo = (code: string) => `/teams/${team.id}?tab=members&error=${code}`;
	// Someone on the roster, or someone new by full name and email.
	const memberId = id(form.member) ?? (str(form.email) ? await addPerson(env.DB, str(form.name), str(form.email)) : null);
	if (!memberId) redirect(303, errTo(str(form.email) && str(form.name) ? 'email' : 'missing'));
	const lead = isExec(v) && str(form.lead) === '1';
	if (await addToTeam(env.DB, team.id, memberId, lead)) await notifyTeamAdded(env, v, team.id, memberId);
	redirect(303, teamBack(request, team.id, 'members'));
};
