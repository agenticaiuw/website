import { error, redirect } from '@sveltejs/kit';
import { setMeta } from '$lib/server/db';
import { authUrl, configured, connect, syncGroupQuietly } from '$lib/server/google-group';
import { execOnly } from '$lib/server/form';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, url, cookies, platform, locals: { env, viewer } }) => {
	execOnly(viewer);
	if (params.action === 'connect') {
		if (!configured(env)) redirect(303, '/email?show=sent#google');
		const state = crypto.randomUUID();
		cookies.set('google_state', state, { path: '/google', httpOnly: true, secure: true, sameSite: 'lax', maxAge: 600 });
		redirect(303, authUrl(env, state));
	}
	if (params.action === 'callback') {
		const state = cookies.get('google_state');
		cookies.delete('google_state', { path: '/google' });
		const code = url.searchParams.get('code');
		let problem = '';
		if (url.searchParams.get('error')) problem = `Google sign-in didn’t finish (${url.searchParams.get('error')}).`;
		else if (!code || !state || url.searchParams.get('state') !== state) problem = 'That sign-in link expired. Press Connect again.';
		else {
			try {
				await connect(env, code);
				platform?.ctx.waitUntil(syncGroupQuietly(env));
			} catch (e) {
				problem = e instanceof Error ? e.message : String(e);
			}
		}
		if (problem) await setMeta(env.DB, 'google_group_error', problem.slice(0, 500));
		redirect(303, '/email?show=sent#google');
	}
	error(404, 'Not found');
};
