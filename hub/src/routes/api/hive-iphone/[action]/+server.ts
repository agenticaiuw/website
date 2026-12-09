import { error, json } from '@sveltejs/kit';
import { memberById } from '$lib/server/db';
import { DEFAULT_INSTALL_URL, buildMobileConfig, fetchPublishedPhone, parseProfileResponse, registerIphone, signEnrollToken, syncMemberIphones, verifyEnrollToken } from '$lib/server/hive-iphone';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, url, locals: { env, viewer } }) => {
	if (params.action === 'profile') {
		const token = await signEnrollToken(env.APP_SECRET, viewer.id);
		const origin = env.DEV_MODE ? url.origin : env.APP_URL.replace(/\/+$/, '');
		const xml = buildMobileConfig(`${origin}/api/hive-iphone/enroll?t=${encodeURIComponent(token)}`, token);
		return new Response(xml, { headers: { 'Content-Type': 'application/x-apple-aspen-config; charset=utf-8', 'Content-Disposition': 'attachment; filename="hive-register.mobileconfig"', 'Cache-Control': 'no-store' } });
	}
	if (params.action === 'status') {
		const published = await fetchPublishedPhone();
		const devices = await syncMemberIphones(env.DB, viewer.id, published);
		return json({ devices, install: published?.install ?? DEFAULT_INSTALL_URL, build: published?.build ?? 0, totalRegistered: published?.devices.size ?? 0 });
	}
	error(404, 'Not found');
};

export const POST: RequestHandler = async ({ params, request, url, locals: { env } }) => {
	if (params.action !== 'enroll') error(404, 'Not found');
	const origin = env.DEV_MODE ? url.origin : env.APP_URL.replace(/\/+$/, '');
	const done = (q: string) => new Response(null, { status: 301, headers: { Location: `${origin}/hive-iphone?${q}`, 'Cache-Control': 'no-store' } });
	const payload = parseProfileResponse(await request.arrayBuffer());
	if (!payload) return done('error=iphone-udid');
	const memberId = await verifyEnrollToken(env.APP_SECRET, payload.challenge || url.searchParams.get('t') || '');
	if (!memberId) return done('error=iphone-expired');
	const member = await memberById(env.DB, memberId);
	if (!member?.active) return done('error=forbidden');
	const res = await registerIphone(env, member, payload);
	return done(res.ok ? `ok=iphone-${res.status}` : `error=iphone-${res.code}`);
};
