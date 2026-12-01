import { newSessionToken } from '$lib/server/auth';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals: { env } }) => ({
	title: 'MCP & CLI',
	active: 'connect' as const,
	hubUrl: env.APP_URL,
	mcpUrl: `${env.APP_URL}/mcp`,
	cliUrl: `${env.APP_URL}/cli.mjs`
});

export const actions: Actions = {
	token: async ({ locals: { env, viewer } }) => {
		const { token } = await newSessionToken(env, viewer.id);
		return { token };
	}
};
