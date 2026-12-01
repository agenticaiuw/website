import { redirect } from '@sveltejs/kit';
import { id, readForm, str } from '$lib/server/form';
import { run } from '$lib/server/db';
import { teamBack } from '$lib/server/people';
import { isExec } from '$lib/perm';
import type { RequestHandler } from './$types';

/**
 * A person's title on a team, whether they lead it, and whether they can edit the team's page.
 * Only what is sent changes. The hub's own form also lists the boxes it showed (`boxes`), because
 * an unticked box is sent as nothing. Execs are never leads: they run every team.
 */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	if (!isExec(v)) redirect(303, '/?error=forbidden');
	const teamId = id(params.id);
	const form = await readForm(request);
	const shown = str(form.boxes).split(',');
	const flag = (key: string) => (form[key] !== undefined ? Number(str(form[key]) === '1') : shown.includes(key) ? 0 : null);
	await run(
		env.DB,
		`UPDATE team_members SET title = COALESCE(?, title),
		 is_lead = COALESCE(?, is_lead) * (SELECT role != 'exec' FROM members WHERE id = member_id),
		 can_manage_page = COALESCE(?, can_manage_page)
		 WHERE team_id = ? AND member_id = ?`,
		form.title === undefined ? null : str(form.title, 60),
		flag('lead'),
		flag('page'),
		teamId ?? 0,
		id(params.member) ?? 0
	);
	redirect(303, teamBack(request, teamId, 'members'));
};
