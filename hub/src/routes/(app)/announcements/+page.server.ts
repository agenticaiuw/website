import { fail, redirect } from '@sveltejs/kit';
import { isExec } from '$lib/perm';
import { all } from '$lib/server/db';
import { id, readForm, str } from '$lib/server/form';
import { canPostAnnouncement, createAnnouncement, isDiscordWebhookUrl, listAnnouncements, loadIntegrationsConfig } from '$lib/server/integrations';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, locals: { env, viewer: v } }) => {
	const teamFilter = id(url.searchParams.get('team'));
	const [announcements, teams, cfg] = await Promise.all([
		listAnnouncements(env.DB, v, { teamId: teamFilter, limit: 60 }),
		all<{ id: number; name: string; kind: string }>(
			env.DB,
			`SELECT id, name, kind FROM teams WHERE archived = 0 ${isExec(v) ? '' : "AND kind = 'project'"} ORDER BY kind = 'exec' DESC, name COLLATE NOCASE`
		),
		loadIntegrationsConfig(env.DB)
	]);
	const postableTeams = teams.filter((t) => canPostAnnouncement(v, t.id));
	const canCreate = isExec(v) || postableTeams.length > 0;
	const configuredTeamWebhooks = Object.keys(cfg.team_webhooks)
		.filter((k) => isDiscordWebhookUrl(cfg.team_webhooks[k]))
		.map(Number);

	return {
		title: 'Announcements',
		active: 'announcements' as const,
		zone: env.TIMEZONE,
		announcements,
		teams,
		teamFilter,
		postableTeams,
		canCreate,
		canPostClub: isExec(v),
		hasClubWebhook: isDiscordWebhookUrl(cfg.discord_announcements_webhook),
		configuredTeamWebhooks
	};
};

export const actions: Actions = {
	create: async ({ request, locals: { env, viewer: v } }) => {
		const form = await readForm(request);
		const title = str(form.title, 200);
		const body = str(form.body, 15_000);
		const teamId = id(form.team_id);
		const pinned = str(form.pinned) === '1';
		const postToDiscord = str(form.post_to_discord) === '1';
		if (!title || !body) return fail(400, { error: 'Enter a title and message.' });
		try {
			const res = await createAnnouncement(env, v, { title, body, teamId, pinned, postToDiscord });
			const notice = postToDiscord ? (res.discordOk ? 'ok=discord-posted' : 'error=discord-failed') : 'ok=created';
			redirect(303, `/announcements/${res.id}?${notice}`);
		} catch (e) {
			if (e && typeof e === 'object' && 'status' in e && 'location' in e) throw e;
			return fail(400, { error: e instanceof Error ? e.message : 'Could not create announcement.' });
		}
	}
};
