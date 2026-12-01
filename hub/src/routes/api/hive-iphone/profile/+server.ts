import { buildMobileConfig, signEnrollToken } from '$lib/server/hive-iphone';
import type { RequestHandler } from './$types';

/** Serves the temporary Apple Profile Service .mobileconfig that reads this iPhone's UDID once. */
export const GET: RequestHandler = async ({ locals: { env, viewer }, url }) => {
	const token = await signEnrollToken(env.APP_SECRET, viewer.id);
	const origin = env.DEV_MODE ? url.origin : env.APP_URL.replace(/\/+$/, '');
	const enrollUrl = `${origin}/api/hive-iphone/enroll?t=${encodeURIComponent(token)}`;
	const xml = buildMobileConfig(enrollUrl, token);
	return new Response(xml, {
		headers: {
			'Content-Type': 'application/x-apple-aspen-config; charset=utf-8',
			'Content-Disposition': 'attachment; filename="hive-register.mobileconfig"',
			'Cache-Control': 'no-store'
		}
	});
};
