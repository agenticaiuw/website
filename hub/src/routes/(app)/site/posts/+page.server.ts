import { error, redirect } from '@sveltejs/kit';
import { run } from '$lib/server/db';
import { id, readForm } from '$lib/server/form';
import { socialCalendarSlug } from '$lib/server/knowledge';
import { businessOnly } from '$lib/server/form';
import { addPost, readPost, savePost } from '$lib/server/knowledge-public';
import type { Actions, PageServerLoad } from './$types';

/** When each social media post goes out, where, and who posts it. Execs and the Business team. */
const backUrl = async (db: D1Database) => `/handbook/${await socialCalendarSlug(db)}`;

export const load: PageServerLoad = async ({ locals: { env } }) => redirect(303, (await backUrl(env.DB)) + '#social-posts');

export const actions: Actions = {
	add: async ({ request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const back = await backUrl(env.DB);
		const { values, error: bad } = readPost(await readForm(request));
		if (bad) redirect(303, `${back}?error=${bad}`);
		await addPost(env.DB, values, viewer.id);
		redirect(303, `${back}?ok=created#social-posts`);
	},
	save: async ({ request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const back = await backUrl(env.DB);
		const form = await readForm(request);
		const postId = id(form.id);
		if (!postId) error(404, 'Not found');
		const { values, error: bad } = readPost(form);
		if (bad) redirect(303, `${back}?error=${bad}`);
		await savePost(env.DB, postId, values);
		redirect(303, `${back}?ok=saved#social-posts`);
	},
	// Planned ↔ posted.
	status: async ({ request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const back = await backUrl(env.DB);
		const form = await readForm(request);
		await run(
			env.DB,
			`UPDATE social_posts SET status = CASE status WHEN 'posted' THEN 'planned' ELSE 'posted' END, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
			id(form.id) ?? 0
		);
		redirect(303, `${back}?ok=saved#social-posts`);
	},
	delete: async ({ request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const back = await backUrl(env.DB);
		await run(env.DB, 'DELETE FROM social_posts WHERE id = ?', id((await readForm(request)).id) ?? 0);
		redirect(303, `${back}?ok=deleted`);
	}
};
