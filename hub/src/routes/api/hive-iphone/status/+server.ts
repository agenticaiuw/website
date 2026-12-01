import { json } from '@sveltejs/kit';
import { DEFAULT_INSTALL_URL, fetchPublishedPhone, syncMemberIphones } from '$lib/server/hive-iphone';
import type { RequestHandler } from './$types';

/** Live status for /hive-iphone auto-polling while a newly registered iPhone build is running. */
export const GET: RequestHandler = async ({ locals: { env, viewer } }) => {
	const published = await fetchPublishedPhone();
	const devices = await syncMemberIphones(env.DB, viewer.id, published);
	return json({
		devices,
		install: published?.install ?? DEFAULT_INSTALL_URL,
		build: published?.build ?? 0,
		totalRegistered: published?.devices.size ?? 0
	});
};
