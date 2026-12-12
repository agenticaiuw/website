import { redirect } from '@sveltejs/kit';
import { isExec } from '$lib/perm';
import { listGithubCommits, listGithubFiles, listGithubRepos, readGithubFile, syncGithubOrg } from '$lib/server/archive';
import { listGithubItems, loadIntegrationsConfig, loadIntegrationsStatus } from '$lib/server/integrations';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, locals: { env, viewer: v } }) => {
	const [repos, cfg, status] = await Promise.all([
		listGithubRepos(env.DB),
		loadIntegrationsConfig(env.DB),
		loadIntegrationsStatus(env.DB)
	]);
	const reqRepo = (url.searchParams.get('repo') ?? '').trim();
	const activeRepo = repos.find((r) => r.full_name.toLowerCase() === reqRepo.toLowerCase()) ?? repos[0] ?? null;
	const tabParam = (url.searchParams.get('tab') ?? 'code').trim();
	const tab = tabParam === 'commits' || tabParam === 'prs' ? tabParam : 'code';
	const filePath = (url.searchParams.get('path') ?? '').trim();
	const q = (url.searchParams.get('q') ?? '').trim();

	const [files, commits, items, openFile] = await Promise.all([
		activeRepo ? listGithubFiles(env.DB, activeRepo.full_name, q || undefined, 400) : Promise.resolve([]),
		activeRepo ? listGithubCommits(env.DB, { repo: activeRepo.full_name, limit: 40 }) : Promise.resolve([]),
		listGithubItems(env.DB, { repo: activeRepo?.full_name, limit: 50 }),
		activeRepo && filePath ? readGithubFile(env, activeRepo.full_name, filePath) : Promise.resolve(null)
	]);

	return {
		title: 'GitHub',
		active: 'github' as const,
		zone: env.TIMEZONE,
		org: cfg.github_org || 'agenticaiuw',
		repos,
		activeRepo,
		tab,
		q,
		files,
		commits,
		items,
		openFile,
		status: {
			summary: status.github_org_summary || status.github_summary || '',
			syncedAt: status.github_org_synced_at || status.github_synced_at || ''
		},
		canSync: isExec(v)
	};
};

export const actions: Actions = {
	sync: async ({ locals: { env, viewer: v } }) => {
		if (!isExec(v)) redirect(303, '/github?error=forbidden');
		const res = await syncGithubOrg(env, { force: true, maxFilesPerRun: 120 });
		redirect(303, `/github?${res.ok ? 'ok=github-synced' : 'error=sync-failed'}`);
	}
};
