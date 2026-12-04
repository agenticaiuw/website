import { redirect } from '@sveltejs/kit';
import { isExec } from '$lib/perm';
import { first, memberById, run } from '$lib/server/db';
import { readForm, str } from '$lib/server/form';
import { memberPasskeys } from '$lib/server/passkeys';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals: { env, viewer } }) => {
	const [me, keys, managesPage] = await Promise.all([
		memberById(env.DB, viewer.id),
		memberPasskeys(env.DB, viewer.id),
		first(env.DB, 'SELECT 1 FROM team_members WHERE member_id = ? AND can_manage_page = 1 LIMIT 1', viewer.id)
	]);
	return {
		title: 'Settings',
		active: 'settings' as const,
		zone: env.TIMEZONE,
		// The same people knowledge.ts lets edit a page (execs, leads, page managers), and anyone with a key already.
		canSign: isExec(viewer) || viewer.leadOf.size > 0 || !!managesPage || keys.length > 0,
		profile: {
			name: me?.name ?? viewer.name,
			email: me?.email ?? viewer.email,
			major: me?.major ?? '',
			discord: me?.discord ?? '',
			github: me?.github ?? '',
			available_hours: me?.available_hours ?? null
		},
		passkeys: keys.map(({ id, label, fingerprint, created_at, revoked_at }) => ({
			id,
			label,
			fingerprint,
			created_at,
			revoked_at
		}))
	};
};

export const actions: Actions = {
	profile: async ({ request, locals: { env, viewer } }) => {
		const form = await readForm(request);
		const name = str(form.name, 100);
		if (!name) redirect(303, '/settings?error=missing');
		const github = str(form.github, 100)
			.replace(/^@|^https?:\/\/(www\.)?github\.com\//i, '')
			.replace(/\/.*$/, '');
		if (github && !/^[A-Za-z0-9-]{1,39}$/.test(github)) redirect(303, '/settings?error=github');
		const rawHours = str(form.available_hours, 10);
		let availableHours: number | null = null;
		if (rawHours !== '') {
			const n = Number(rawHours);
			if (!Number.isFinite(n) || n < 0 || n > 168) redirect(303, '/settings?error=missing');
			availableHours = Math.round(n * 2) / 2;
		}
		await run(
			env.DB,
			'UPDATE members SET name = ?, major = ?, discord = ?, github = ?, available_hours = ? WHERE id = ?',
			name,
			str(form.major, 120),
			str(form.discord, 100),
			github,
			availableHours,
			viewer.id
		);
		redirect(303, '/settings?ok=saved');
	}
};
