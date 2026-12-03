import { redirect } from '@sveltejs/kit';
import { surveyArchiveKey } from '$lib/club-needs';
import { visibleFiles } from '$lib/server/files';
import { all, run } from '$lib/server/db';
import { id, readForm, str } from '$lib/server/form';
import { saveLayout } from '$lib/server/kb-layout';
import { buildStructureDocument, latestStructureCommit, loadKbConfig } from '$lib/server/kb-structure';
import { createPage, pagesFor, type Audience } from '$lib/server/knowledge';
import { SECTIONS } from '$lib/server/site/schema';
import { sectionData } from '$lib/server/site/store';
import { isExec } from '$lib/perm';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals: { env, viewer: v } }) => {
	const [readable, files, metadata, config, teamsSite, fieldMappings] = await Promise.all([
		pagesFor(env.DB, v),
		visibleFiles(env.DB, v),
		all<{ id: number; published: number; edited_at: string | null }>(
			env.DB,
			`SELECT p.id,
			EXISTS(SELECT 1 FROM kb_website_fields WHERE page_id=p.id) AS published,
			(SELECT max(edited_at) FROM kb_revisions WHERE page_id=p.id AND social_post_id IS NULL) AS edited_at
			FROM kb_pages p WHERE p.removed_at=''`
		),
		loadKbConfig(env.DB),
		sectionData(env.DB, 'teams'),
		all<{ section: string; slug: string; title: string }>(
			env.DB,
			`SELECT f.section, p.slug, p.title FROM kb_website_fields f JOIN kb_pages p ON p.id = f.page_id WHERE p.removed_at = ''`
		).catch(() => [])
	]);
	const mappingBySection = new Map(fieldMappings.map((m) => [m.section, m]));
	const websiteVars = SECTIONS.filter((s) => mappingBySection.has(s.key)).map((s) => {
		const m = mappingBySection.get(s.key)!;
		return {
			key: s.key,
			title: s.title,
			where: s.where,
			fields: s.fields.map((f) => f.label).slice(0, 6).join(' · '),
			pageTitle: m.title,
			href: `/handbook/${m.slug}#${s.key}`,
			editHref: `/handbook/${m.slug}?edit#${s.key}`
		};
	});
	const publishedTeamIds = new Set(
		(Array.isArray(teamsSite.data.items) ? (teamsSite.data.items as Record<string, unknown>[]) : [])
			.map((i) => Number(i?.team))
			.filter((n) => Number.isInteger(n) && n > 0)
	);
	const meta = new Map(metadata.map((m) => [m.id, m]));
	const pages = readable.map((p) => ({
		...p,
		published: meta.get(p.id)?.published || (p.team_id !== null && publishedTeamIds.has(p.team_id) ? 1 : 0),
		edited_at: meta.get(p.id)?.edited_at
	}));
	const areasMap = new Map<string, { name: string; description: string; pages: typeof pages }>();
	for (const name of config.sectionOrder) {
		areasMap.set(name, { name, description: config.sectionDescriptions.get(name) ?? '', pages: [] });
	}
	for (const p of pages) {
		const name = p.area || (p.team_id !== null ? 'Teams' : 'Other');
		let area = areasMap.get(name);
		if (!area) {
			area = { name, description: config.sectionDescriptions.get(name) ?? '', pages: [] };
			areasMap.set(name, area);
		}
		area.pages.push(p);
	}
	const areas = [...areasMap.values()].filter((a) => a.pages.length > 0);
	const exec = isExec(v);
	const [structure, structureHead] = exec ? await Promise.all([buildStructureDocument(env.DB), latestStructureCommit(env.DB)]) : [null, null];
	return {
		title: config.terminology.hubLabel,
		active: 'handbook' as const,
		zone: env.TIMEZONE,
		terminology: config.terminology,
		areas,
		websiteVars,
		structure,
		structureBase: structureHead?.id ?? 0,
		archive: files
			.map(({ place, files }) => ({
				place: place.name,
				files: files.filter((f) => f.key !== surveyArchiveKey).map(({ key, name }) => ({ key, name }))
			}))
			.filter((group) => group.files.length),
		removed: exec ? await all<{ id: number; title: string; removed_at: string }>(env.DB, `SELECT id, title, removed_at FROM kb_pages WHERE removed_at != '' ORDER BY removed_at DESC`) : []
	};
};

export const actions: Actions = {
	layout: async ({ request, url, locals: { env, viewer: v } }) => saveLayout(await readForm(request), env, v, url, () => '/handbook'),
	create: async ({ request, locals: { env, viewer: v } }) => {
		if (!isExec(v)) redirect(303, '/handbook?error=forbidden');
		const form = await readForm(request);
		const title = str(form.title, 120).trim();
		if (!title) redirect(303, '/handbook?error=missing');
		const audience: Audience = form.audience === 'execs' ? 'execs' : 'members';
		const slug = await createPage(env.DB, v, { title, area: str(form.area, 60).trim(), audience });
		redirect(303, `/handbook/${slug}?edit`);
	},
	restore: async ({ request, locals: { env, viewer: v } }) => {
		if (!isExec(v)) redirect(303, '/handbook?error=forbidden');
		const page = id((await readForm(request)).id);
		if (page) await run(env.DB, `UPDATE kb_pages SET removed_at = '' WHERE id = ?`, page);
		redirect(303, '/handbook?ok=page-restored');
	}
};
