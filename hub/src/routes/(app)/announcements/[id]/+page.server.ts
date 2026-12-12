import { error, fail, redirect } from '@sveltejs/kit';
import { isExec } from '$lib/perm';
import { id, readForm, str } from '$lib/server/form';
import {
	addComment,
	deleteAnnouncement,
	deleteComment,
	getAnnouncement,
	isDiscordWebhookUrl,
	listComments,
	loadIntegrationsConfig,
	mirrorAnnouncementToDiscord,
	updateAnnouncement
} from '$lib/server/integrations';
import { backlinksFor } from '$lib/server/knowledge';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals: { env, viewer: v } }) => {
	const annId = id(params.id) ?? 0;
	const announcement = await getAnnouncement(env.DB, v, annId);
	if (!announcement) error(404, 'Not found');
	const [comments, backlinks, cfg] = await Promise.all([
		listComments(env.DB, 'announcement', announcement.id),
		backlinksFor(env.DB, v, `/announcements/${announcement.id}`),
		loadIntegrationsConfig(env.DB)
	]);
	const canEdit = isExec(v) || announcement.author_id === v.id;
	const canMirror = canEdit || (!!announcement.team_id && v.leadOf.has(announcement.team_id));
	const hasWebhook = Boolean(
		(announcement.team_id && isDiscordWebhookUrl(cfg.team_webhooks[String(announcement.team_id)] ?? '')) ||
			isDiscordWebhookUrl(cfg.discord_announcements_webhook)
	);
	return {
		title: announcement.title,
		active: 'announcements' as const,
		zone: env.TIMEZONE,
		announcement,
		comments,
		backlinks,
		canEdit,
		canMirror,
		hasWebhook
	};
};

export const actions: Actions = {
	edit: async ({ params, request, locals: { env, viewer: v } }) => {
		const annId = id(params.id) ?? 0;
		const form = await readForm(request);
		try {
			await updateAnnouncement(env.DB, v, annId, {
				title: str(form.title, 200),
				body: str(form.body, 15_000),
				pinned: str(form.pinned) === '1'
			});
			redirect(303, `/announcements/${annId}?ok=saved`);
		} catch (e) {
			if (e && typeof e === 'object' && 'status' in e && 'location' in e) throw e;
			return fail(400, { error: e instanceof Error ? e.message : 'Could not save.' });
		}
	},
	discord: async ({ params, locals: { env, viewer: v } }) => {
		const annId = id(params.id) ?? 0;
		const res = await mirrorAnnouncementToDiscord(env, v, annId);
		redirect(303, `/announcements/${annId}?${res.ok ? 'ok=discord-posted' : 'error=discord-failed'}`);
	},
	remove: async ({ params, locals: { env, viewer: v } }) => {
		const annId = id(params.id) ?? 0;
		try {
			await deleteAnnouncement(env.DB, v, annId);
			redirect(303, '/announcements?ok=deleted');
		} catch (e) {
			if (e && typeof e === 'object' && 'status' in e && 'location' in e) throw e;
			return fail(400, { error: e instanceof Error ? e.message : 'Could not delete.' });
		}
	},
	comment: async ({ params, request, locals: { env, viewer: v } }) => {
		const annId = id(params.id) ?? 0;
		if (!(await getAnnouncement(env.DB, v, annId))) error(404, 'Not found');
		const body = str((await readForm(request)).body, 5000);
		if (!body) redirect(303, `/announcements/${annId}?error=missing`);
		await addComment(env.DB, v, 'announcement', annId, body);
		redirect(303, `/announcements/${annId}?ok=commented`);
	},
	deleteComment: async ({ params, request, locals: { env, viewer: v } }) => {
		const annId = id(params.id) ?? 0;
		const cid = id((await readForm(request)).comment_id) ?? 0;
		if (cid) await deleteComment(env.DB, v, cid).catch(() => {});
		redirect(303, `/announcements/${annId}?ok=deleted`);
	}
};
