import { memberById } from '$lib/server/db';
import { parseProfileResponse, registerIphone, verifyEnrollToken } from '$lib/server/hive-iphone';
import type { RequestHandler } from './$types';

/**
 * Callback from iOS profiled after the member installs the temporary Profile Service .mobileconfig.
 * Apple requires a 301 Moved Permanently response to hand control back to Safari.
 */
export const POST: RequestHandler = async ({ request, url, locals: { env } }) => {
	const origin = env.DEV_MODE ? url.origin : env.APP_URL.replace(/\/+$/, '');
	const done = (query: string) =>
		new Response(null, {
			status: 301,
			headers: { Location: `${origin}/hive-iphone?${query}`, 'Cache-Control': 'no-store' }
		});

	const payload = parseProfileResponse(await request.arrayBuffer());
	if (!payload) return done('error=iphone-udid');

	const token = payload.challenge || url.searchParams.get('t') || '';
	const memberId = await verifyEnrollToken(env.APP_SECRET, token);
	if (!memberId) return done('error=iphone-expired');

	const member = await memberById(env.DB, memberId);
	if (!member?.active) return done('error=forbidden');

	const res = await registerIphone(env, member, payload);
	if (!res.ok) return done(`error=iphone-${res.code}`);
	return done(`ok=iphone-${res.status}`);
};
