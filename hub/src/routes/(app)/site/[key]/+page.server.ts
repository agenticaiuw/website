import { error, redirect } from '@sveltejs/kit';
import { id, readForm } from '$lib/server/form';
import { savePublicFields, topicForSection } from '$lib/server/knowledge-public';
import { businessOnly } from '$lib/server/form';
import { changesOf, coerce, defaultsFor, latestRows, loadHistory, saveSection, sectionByKey, teamNames, versionById } from '$lib/server/site';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, url, locals: { env, viewer } }) => {
	const vId = id(url.searchParams.get('v'));
	if (vId) {
		businessOnly(viewer);
		const v = await versionById(env.DB, vId);
		const section = v && sectionByKey(v.section);
		if (!v || !section) error(404, 'Not found');
		const [latest, teams] = await Promise.all([latestRows(env.DB), teamNames(env.DB)]);
		return {
			mode: 'version' as const,
			title: `Version ${v.id}`,
			active: 'handbook' as const,
			zone: env.TIMEZONE,
			section: { key: section.key, title: section.title },
			version: { id: v.id, name: v.name, edited_at: v.edited_at, restored_from: v.restored_from, note: v.note },
			live: latest.get(v.section)?.id === v.id,
			changes: changesOf(v, teams)
		};
	}
	if (params.key === 'history' || url.searchParams.has('history')) {
		businessOnly(viewer);
		const section = params.key === 'history' ? undefined : sectionByKey(params.key);
		if (params.key !== 'history' && !section) error(404, 'Not found');
		const h = await loadHistory(env.DB, url, section);
		return {
			mode: 'history' as const,
			title: section ? `${section.title}: history` : 'Website history',
			active: 'handbook' as const,
			zone: env.TIMEZONE,
			section: section ? { key: section.key, title: section.title } : null,
			base: section ? `/site/${section.key}?history=1` : '/site/history',
			...h
		};
	}
	const topic = await topicForSection(env.DB, params.key);
	if (!topic) {
		if (params.key === 'teams') redirect(303, `/handbook${url.search}`);
		error(404);
	}
	redirect(303, `/handbook/${topic.slug}${url.search}#${params.key}`);
};

export const actions: Actions = {
	save: async ({ params, request, locals: { env, viewer } }) => {
		const topic = await topicForSection(env.DB, params.key);
		if (!topic) error(404);
		return savePublicFields(request, env, viewer, topic.slug, params.key);
	},
	restore: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const section = sectionByKey(params.key);
		const v = await versionById(env.DB, id((await readForm(request)).id) ?? 0);
		if (!section || !v || v.section !== section.key) error(404, 'Not found');
		const data = coerce(section.fields, { ...defaultsFor(section.key), ...JSON.parse(v.data) }, []);
		await saveSection(env.DB, section.key, data, viewer.id, `Restored version ${v.id}`, v.id);
		redirect(303, `/site/${section.key}?ok=restored`);
	},
	restoreOriginal: async ({ params, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const section = sectionByKey(params.key);
		if (!section) error(404, 'Not found');
		await saveSection(env.DB, section.key, defaultsFor(section.key), viewer.id, 'Restored the original site text');
		redirect(303, `/site/${section.key}?ok=restored`);
	}
};
