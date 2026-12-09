import { error } from '@sveltejs/kit';
import { isExec } from '$lib/perm';
import { readForm } from '$lib/server/form';
import { saveLayout } from '$lib/server/kb-structure';
import { buildStructureDocument, latestStructureCommit, structureCommitLog } from '$lib/server/kb-structure';
import type { Actions, PageServerLoad } from './$types';

/** The raw JSON view of the layout, for bulk changes. Most edits happen inline on the pages. */
export const load: PageServerLoad = async ({ locals: { env, viewer: v } }) => {
	if (!isExec(v)) error(404, 'Not found');
	const [doc, commits, head] = await Promise.all([buildStructureDocument(env.DB), structureCommitLog(env.DB, env.APP_SECRET), latestStructureCommit(env.DB)]);
	return {
		title: 'Knowledge base structure',
		active: 'handbook' as const,
		zone: env.TIMEZONE,
		doc,
		json: JSON.stringify(doc, null, 2),
		base: head?.id ?? 0,
		commits
	};
};

export const actions: Actions = {
	save: async ({ request, url, locals: { env, viewer: v } }) => saveLayout(await readForm(request), env, v, url, () => '/handbook/structure')
};
