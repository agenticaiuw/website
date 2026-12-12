import { json } from '@sveltejs/kit';
import { handleGithubWebhook } from '$lib/server/integrations';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals: { env } }) => {
	const result = await handleGithubWebhook(env, request);
	return json(result.body, { status: result.status });
};
