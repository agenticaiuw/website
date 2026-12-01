import { redirect } from '@sveltejs/kit';
import { first, run } from '$lib/server/db';
import { id, readForm, str } from '$lib/server/form';
import { teamBack } from '$lib/server/people';
import { loadTeamPage } from '$lib/server/team-page';
import { isExec } from '$lib/perm';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, url, locals: { env, viewer } }) => loadTeamPage(env, viewer, url, params.id);

export const actions: Actions = {
	// Team settings from the Teams page (archiving; name & visibility live in the Knowledge base).
	default: async ({ params, request, locals: { env, viewer: v } }) => {
		if (!isExec(v)) redirect(303, '/?error=forbidden');
		const teamId = id(params.id);
		if (!teamId) redirect(303, '/?error=missing');
		const form = await readForm(request);
		const archived = str(form.archived) === '1' ? 1 : 0;
		const name = str(form.name, 100);
		if (name) {
			if (await first(env.DB, 'SELECT 1 FROM teams WHERE lower(name) = lower(?) AND id != ?', name, teamId)) {
				redirect(303, `/teams/${teamId}?error=exists`);
			}
			await run(env.DB, 'UPDATE teams SET name = ?, kind = ?, archived = ? WHERE id = ?', name, str(form.kind) === 'exec' ? 'exec' : 'project', archived, teamId);
		} else {
			await run(env.DB, 'UPDATE teams SET archived = ? WHERE id = ?', archived, teamId);
		}
		redirect(303, teamBack(request, teamId));
	}
};
