import { redirect, error } from '@sveltejs/kit';
import { savePublicFields, topicForSection } from '$lib/server/knowledge-public';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, url, locals: { env } }) => {
	const topic = await topicForSection(env.DB, params.key);
	if (!topic) {
		if (params.key === 'teams') redirect(303, `/handbook${url.search}`);
		error(404);
	}
	redirect(303, `/handbook/${topic.slug}${url.search}#${params.key}`);
};
export const actions: Actions = { default: async ({params,request,locals:{env,viewer}}) => {
	const topic = await topicForSection(env.DB, params.key);
	if (!topic) error(404);
	return savePublicFields(request, env, viewer, topic.slug, params.key);
} };
