import { redirect } from '@sveltejs/kit';
import { isExec } from '$lib/perm';
import { str } from '$lib/server/form';
import { APPLE_DEVICE_LIMIT, DEFAULT_INSTALL_URL, fetchPublishedPhone, registerIphone, syncMemberIphones } from '$lib/server/hive-iphone';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals: { env, viewer } }) => {
	const published = await fetchPublishedPhone();
	const devices = await syncMemberIphones(env.DB, viewer.id, published);
	return {
		active: 'hive-iphone' as const,
		devices,
		install: published?.install ?? DEFAULT_INSTALL_URL,
		build: published?.build ?? 0,
		totalRegistered: isExec(viewer) ? (published?.devices.size ?? 0) : null,
		appleLimit: APPLE_DEVICE_LIMIT
	};
};

export const actions: Actions = {
	manual: async ({ request, locals: { env, viewer } }) => {
		const f = await request.formData();
		const udid = str(f.get('udid'), 80);
		const deviceName = str(f.get('name'), 50);
		const res = await registerIphone(env, viewer, { udid, deviceName });
		if (!res.ok) redirect(303, `/hive-iphone?error=iphone-${res.code}`);
		redirect(303, `/hive-iphone?ok=iphone-${res.status}`);
	}
};
