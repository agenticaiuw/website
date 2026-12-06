import { error, fail, redirect } from '@sveltejs/kit';
import { canRunBusiness, isExec } from '../perm.ts';
import type { Env, Viewer } from '../types.ts';
import { all, first } from './db.ts';
import { id, readForm, str } from './form.ts';
import { applySectionOverrides, loadKbConfig } from './kb-structure.ts';
import { canEdit, slugify, type KbPage } from './knowledge.ts';
import { repeatedSource } from './knowledge-duplicates.ts';
import { businessOnly } from './perm.ts';
import { SECTIONS, type Field, type Section } from './site/schema.ts';
import { coerce, hubTeams, saveSection, sectionData, withHubTeams, type HubTeam } from './site/store.ts';
import { edit } from './site/views.ts';
import { boardPeople, siteFeed } from './website.ts';

type Data = Record<string, unknown>;

const plain = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** The fields edited on an individual team's own page (everything on a team entry except the Hub team picker). */
export function singleTeamFields(teamsSection: Section): Field[] {
	const list = teamsSection.fields.find((f) => f.t === 'list' && f.k === 'items');
	if (!list || list.t !== 'list') return [];
	const byKey = new Map(list.fields.map((f) => [f.k, f]));
	const order = ['line', 'goals', 'code'];
	const ordered = order.map((k) => byKey.get(k)).filter((f): f is Field => !!f);
	const rest = list.fields.filter((f) => f.k !== 'team' && f.k !== 'k' && !order.includes(f.k));
	return [...ordered, ...rest];
}

/** Shared copy at the top of the public Teams page (label, heading, intro, goals heading, code heading). */
export function sharedTeamsFields(teamsSection: Section): Field[] {
	return teamsSection.fields.filter((f) => f.k !== 'items');
}

/** Finds an item in `sections.teams.items` belonging to `teamId` (falling back to name match for legacy entries). */
export function findTeamItemIndex(items: Data[], teamId: number, teamName?: string): number {
	const byId = items.findIndex((i) => Number(i.team) === teamId);
	if (byId >= 0) return byId;
	if (!teamName) return -1;
	const target = plain(teamName);
	return items.findIndex((i) => [i.short, i.name, plain(i.name).replace(/ (team|agent)$/, '')].some((n) => plain(n) === target));
}

export const topicForSection = (db: D1Database, key: string) =>
	first<{ slug: string }>(db, 'SELECT p.slug FROM kb_website_fields f JOIN kb_pages p ON p.id=f.page_id WHERE f.section=?', key);

export async function knowledgeSources(db: D1Database) {
	const [rows, config] = await Promise.all([
		all<{ section: string; slug: string }>(db, 'SELECT f.section,p.slug FROM kb_website_fields f JOIN kb_pages p ON p.id=f.page_id'),
		loadKbConfig(db)
	]);
	const entries: [string, { title: string; href: string }][] = rows.flatMap(({ section, slug }) => {
		const base = SECTIONS.find((s) => s.key === section);
		if (!base) return [];
		const eff = applySectionOverrides(base, config);
		return [[section, { title: eff.title, href: `/handbook/${slug}#${section}` }]];
	});
	if (!entries.some(([k]) => k === 'teams')) {
		const base = SECTIONS.find((s) => s.key === 'teams');
		const eff = base ? applySectionOverrides(base, config) : null;
		entries.push(['teams', { title: eff?.title ?? 'Project teams', href: '/teams' }]);
	}
	if (!entries.some(([k]) => k === 'events')) {
		const base = SECTIONS.find((s) => s.key === 'events');
		const eff = base ? applySectionOverrides(base, config) : null;
		entries.push(['events', { title: eff?.title ?? 'Events', href: '/meetings#events' }]);
	}
	if (!entries.some(([k]) => k === 'board')) {
		const base = SECTIONS.find((s) => s.key === 'board');
		const eff = base ? applySectionOverrides(base, config) : null;
		entries.push(['board', { title: eff?.title ?? 'Board members', href: '/people#board' }]);
	}
	return Object.fromEntries(entries);
}

export type TeamDirectoryLink = {
	teamId: number;
	name: string;
	short: string;
	k: string;
	line: string;
	heads: string[];
	slug: string | null;
};

export async function publicFields(db: D1Database, pageId: number, editable: boolean) {
	const keys = await all<{ section: string; sort: number }>(
		db,
		'SELECT section, sort FROM kb_website_fields WHERE page_id=? ORDER BY sort, section',
		pageId
	).catch(() =>
		all<{ section: string }>(db, 'SELECT section FROM kb_website_fields WHERE page_id=?', pageId).then((r) => r.map((x, i) => ({ ...x, sort: i })))
	);
	if (!keys.length) return [];
	const hasTeams = keys.some((k) => k.section === 'teams');
	const [{ sections }, teams, board, config, teamPages] = await Promise.all([
		siteFeed(db),
		editable || hasTeams ? hubTeams(db) : [],
		editable ? boardPeople(db) : [],
		loadKbConfig(db),
		hasTeams
			? all<{ team_id: number; slug: string }>(db, "SELECT team_id, slug FROM kb_pages WHERE team_id IS NOT NULL AND removed_at = ''")
			: Promise.resolve([])
	]);
	const slugByTeam = new Map(teamPages.map((p) => [p.team_id, p.slug]));
	const order = new Map(keys.map((k, i) => [k.section, i]));
	const matched = SECTIONS.filter((s) => order.has(s.key))
		.sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0))
		.map((s) => applySectionOverrides(s, config));
	return Promise.all(
		matched.map(async (section) => {
			const { data, row } = await sectionData(db, section.key);
			if (editable && section.key === 'board') {
				data.members = (data.members as Record<string, unknown>[]).map((m) => ({
					...m,
					member: m.member ?? board.find((b) => b.name === m.name)?.id
				}));
			}
			const display = ['teams', 'board', 'stats'].includes(section.key) ? sections[section.key] : data;
			const teamLinks: TeamDirectoryLink[] =
				section.key === 'teams'
					? ((display.items as Data[]) ?? []).map((item) => ({
							teamId: Number(item.team),
							name: String(item.name ?? ''),
							short: String(item.short ?? item.name ?? ''),
							k: String(item.k ?? ''),
							line: String(item.line ?? ''),
							heads: Array.isArray(item.heads) ? item.heads.map(String) : [],
							slug: slugByTeam.get(Number(item.team)) ?? null
						}))
					: [];
			return {
				section,
				display,
				teamLinks,
				editor: editable
					? {
							data: section.key === 'stats' ? sections.stats : section.key === 'teams' ? withHubTeams(data, teams) : data,
							base: row?.id ?? 0,
							teams,
							board
						}
					: null
			};
		})
	);
}

export async function savePublicFields(request: Request, env: Env, viewer: Viewer, slug: string, oldKey?: string) {
	businessOnly(viewer);
	const form = await readForm(request);
	const baseSection = SECTIONS.find((s) => s.key === (oldKey ?? str(form.section)));
	if (!baseSection || (await topicForSection(env.DB, baseSection.key))?.slug !== slug) error(404, 'Not found');
	const config = await loadKbConfig(env.DB);
	const section = applySectionOverrides(baseSection, config);
	const raw = str(form.data, 400_000);
	const note = str(form.note, 200);
	const base = id(form.base);
	let input: unknown;
	try {
		input = JSON.parse(raw);
	} catch {
		input = null;
	}
	const { row, data: current } = await sectionData(env.DB, section.key);
	const title = section.title;
	if (!input)
		return fail(400, {
			sectionKey: section.key,
			title,
			data: current,
			errors: ['The editor needs JavaScript turned on to save.'],
			note: '',
			stale: undefined,
			staleShown: false
		});
	const errors: string[] = [];
	// Individual team entries are edited on each team's own page; Project teams edits the shared Teams-page copy.
	const data =
		section.key === 'teams'
			? {
					...coerce(
						section.fields.filter((f) => f.k !== 'items'),
						input,
						errors
					),
					items: Array.isArray(current.items) ? current.items : []
				}
			: coerce(section.fields, input, errors);
	if (section.key === 'stats' && Array.isArray(data.items)) {
		const usedKeys = new Set<string>();
		data.items = (data.items as Data[]).map((item, idx) => {
			const label = String(item.label ?? '').trim();
			let k = String(item.key ?? '')
				.trim()
				.toLowerCase()
				.replace(/[^a-z0-9_-]+/g, '-')
				.replace(/^-+|-+$/g, '');
			if (!k) k = slugify(label) || `stat-${idx + 1}`;
			let candidate = k;
			let suffix = 2;
			while (usedKeys.has(candidate)) candidate = `${k}-${suffix++}`;
			usedKeys.add(candidate);
			const prose = String(item.prose ?? '').trim() || label;
			return { ...item, key: candidate, prose };
		});
	}
	if (section.key === 'board') {
		const valid = new Set((await boardPeople(env.DB)).map((p) => p.id));
		const chosen = (data.members as { member: number }[]).map((p) => p.member);
		if (chosen.some((id) => !valid.has(id)) || new Set(chosen).size !== chosen.length) errors.push('Choose each active board member only once.');
	}
	const repeated = await repeatedSource(env.DB, slug, section.key, current, data, isExec(viewer));
	if (repeated) errors.push(`“${repeated.fact}” already appears in ${repeated.title}. Use its source at ${repeated.href}.`);
	if (errors.length) return fail(400, { sectionKey: section.key, title, data, errors, note, stale: undefined, staleShown: false });
	// Someone else saved while this person was editing: show their work, don't overwrite it silently.
	if ((row?.id ?? null) !== base && str(form.force) !== '1')
		return fail(400, { sectionKey: section.key, title, data, errors: [], note, stale: edit(row), staleShown: true });
	const saved = await saveSection(env.DB, section.key, data, viewer.id, note, null, str(form.force) === '1' ? undefined : base);
	redirect(303, `/handbook/${slug}?ok=${saved ? 'site-saved' : 'site-unchanged'}#${section.key}`);
}

/** Loads a single standalone website section (e.g. 'events' on /meetings or 'board' on /people). */
export async function standalonePublicField(db: D1Database, sectionKey: 'events' | 'board', editable: boolean) {
	const base = SECTIONS.find((s) => s.key === sectionKey);
	if (!base) return null;
	const [{ sections }, teams, board, config, { data, row }] = await Promise.all([
		siteFeed(db),
		editable ? hubTeams(db) : [],
		editable ? boardPeople(db) : [],
		loadKbConfig(db),
		sectionData(db, sectionKey)
	]);
	const section = applySectionOverrides(base, config);
	if (editable && section.key === 'board') {
		data.members = (data.members as Record<string, unknown>[]).map((m) => ({
			...m,
			member: m.member ?? board.find((b) => b.name === m.name)?.id
		}));
	}
	const display = section.key === 'board' ? sections.board : data;
	return {
		section,
		display,
		teamLinks: [] as TeamDirectoryLink[],
		editor: editable ? { data, base: row?.id ?? 0, teams, board } : null
	};
}

/** Saves a standalone website section hosted outside the Knowledge Base (e.g. /meetings or /people). */
export async function saveStandalonePublicField(request: Request, env: Env, viewer: Viewer, sectionKey: 'events' | 'board', backPath: string) {
	businessOnly(viewer);
	const form = await readForm(request);
	const baseSection = SECTIONS.find((s) => s.key === sectionKey);
	if (!baseSection) error(404, 'Not found');
	const config = await loadKbConfig(env.DB);
	const section = applySectionOverrides(baseSection, config);
	const raw = str(form.data, 400_000);
	const note = str(form.note, 200);
	const base = id(form.base);
	let input: unknown;
	try {
		input = JSON.parse(raw);
	} catch {
		input = null;
	}
	const { row, data: current } = await sectionData(env.DB, section.key);
	const title = section.title;
	if (!input) {
		return fail(400, { sectionKey: section.key, title, data: current, errors: ['The editor needs JavaScript turned on to save.'], note: '', stale: undefined, staleShown: false });
	}
	const errors: string[] = [];
	const data = coerce(section.fields, input, errors);
	if (section.key === 'board') {
		const valid = new Set((await boardPeople(env.DB)).map((p) => p.id));
		const chosen = (data.members as { member: number }[]).map((p) => p.member);
		if (chosen.some((memberId) => !valid.has(memberId)) || new Set(chosen).size !== chosen.length) errors.push('Choose each active board member only once.');
	}
	if (errors.length) return fail(400, { sectionKey: section.key, title, data, errors, note, stale: undefined, staleShown: false });
	if ((row?.id ?? null) !== base && str(form.force) !== '1') {
		return fail(400, { sectionKey: section.key, title, data, errors: [], note, stale: edit(row), staleShown: true });
	}
	const saved = await saveSection(env.DB, section.key, data, viewer.id, note, null, str(form.force) === '1' ? undefined : base);
	redirect(303, `${backPath}?ok=${saved ? 'site-saved' : 'site-unchanged'}#${section.key}`);
}

export type TeamWebsiteDisplay = {
	k: string;
	name: string;
	short: string;
	line: string;
	goals: string[];
	code: string[];
	heads: string[];
	leads: { name: string; title: string }[];
};

export type TeamWebsiteShared = {
	label: string;
	heading: string;
	lede: string;
	goalsLabel: string;
	codeLabel: string;
};

const readShared = (data: Data): TeamWebsiteShared => ({
	label: String(data.label ?? ''),
	heading: String(data.heading ?? ''),
	lede: String(data.lede ?? ''),
	goalsLabel: String(data.goalsLabel ?? ''),
	codeLabel: String(data.codeLabel ?? '')
});

export type TeamWebsiteEntry = {
	exists: boolean;
	teamId: number;
	teamName: string;
	hub: HubTeam | null;
	goalsLabel: string;
	codeLabel: string;
	repoHref: string;
	fields: Field[];
	sharedFields: Field[];
	display: TeamWebsiteDisplay | null;
	editor: {
		data: { k: string; line: string; goals: string[]; code: string[]; shared?: TeamWebsiteShared };
		base: number;
		canRemove: boolean;
		canEditShared: boolean;
	} | null;
};

/** One project team's public website entry, loaded for editing right on that team's own KB page. */
export async function teamWebsiteEntry(
	db: D1Database,
	team: { id: number; name: string },
	editable: boolean,
	canManageSite: boolean
): Promise<TeamWebsiteEntry> {
	const [{ data, row }, { data: project }, teams, config] = await Promise.all([
		sectionData(db, 'teams'),
		sectionData(db, 'project'),
		hubTeams(db),
		loadKbConfig(db)
	]);
	const baseSection = SECTIONS.find((s) => s.key === 'teams')!;
	const effSection = applySectionOverrides(baseSection, config);
	const fields = singleTeamFields(effSection);
	const sharedFields = sharedTeamsFields(effSection);
	const resolved = withHubTeams(data, teams);
	const resolvedItems = (resolved.items as Data[]) ?? [];
	const matched = resolvedItems.find((i) => Number(i.team) === team.id);
	const hub = teams.find((t) => t.id === team.id) ?? null;
	const goalsLabel = typeof data.goalsLabel === 'string' && data.goalsLabel.trim() ? data.goalsLabel.trim() : 'Goals this semester';
	const codeLabel = typeof data.codeLabel === 'string' && data.codeLabel.trim() ? data.codeLabel.trim() : 'Code';
	const repoHref = typeof project.repoHref === 'string' ? project.repoHref.trim().replace(/\/$/, '') : '';
	const display: TeamWebsiteDisplay | null = matched
		? {
				k: String(matched.k ?? ''),
				name: String(matched.name ?? hub?.name ?? team.name),
				short: String(matched.short ?? hub?.name ?? team.name),
				line: String(matched.line ?? ''),
				goals: Array.isArray(matched.goals) ? matched.goals.map(String).filter(Boolean) : [],
				code: Array.isArray(matched.code) ? matched.code.map(String).filter(Boolean) : [],
				heads: Array.isArray(matched.heads) ? matched.heads.map(String) : [],
				leads: Array.isArray(matched.leads) ? (matched.leads as { name: string; title: string }[]) : []
			}
		: null;
	return {
		exists: !!display,
		teamId: team.id,
		teamName: team.name,
		hub,
		goalsLabel,
		codeLabel,
		repoHref,
		fields,
		sharedFields,
		display,
		editor: editable
			? {
					data: {
						k: display?.k || slugify(team.name),
						line: display?.line ?? '',
						goals: display?.goals ?? [],
						code: display?.code ?? [],
						...(canManageSite ? { shared: readShared(data) } : {})
					},
					base: row?.id ?? 0,
					canRemove: canManageSite && !!display,
					canEditShared: canManageSite
				}
			: null
	};
}

/** Saves (updates, adds, or removes) a single project team's website entry (and optional shared Teams-page copy) from that team's own page. */
export async function saveTeamWebsiteEntry(
	request: Request,
	env: Env,
	viewer: Viewer,
	page: KbPage,
	team: { id: number; name: string; kind: string }
) {
	if (team.kind !== 'project') error(400, 'Only project teams appear on the public Teams page.');
	const canManageSite = canRunBusiness(viewer);
	const allowed = canManageSite || (await canEdit(env.DB, viewer, page));
	if (!allowed) error(403, 'Not allowed');
	const form = await readForm(request);
	const note = str(form.note, 200);
	const base = id(form.base);
	const remove = str(form.remove) === '1';
	const force = str(form.force) === '1';
	const [{ row, data: current }, config] = await Promise.all([sectionData(env.DB, 'teams'), loadKbConfig(env.DB)]);
	const currentItems = Array.isArray(current.items) ? (current.items as Data[]) : [];
	const idx = findTeamItemIndex(currentItems, team.id, team.name);
	const currentShared = readShared(current);

	if (remove) {
		if (!canManageSite) error(403, 'Not allowed');
		if (idx < 0) redirect(303, `/handbook/${page.slug}?ok=site-unchanged#team-website`);
		if ((row?.id ?? null) !== base && !force) {
			return fail(400, {
				teamWebsite: {
					data: {
						k: String(currentItems[idx].k ?? ''),
						line: String(currentItems[idx].line ?? ''),
						goals: Array.isArray(currentItems[idx].goals) ? currentItems[idx].goals.map(String) : [],
						code: Array.isArray(currentItems[idx].code) ? currentItems[idx].code.map(String) : [],
						shared: currentShared
					},
					errors: [],
					note,
					stale: edit(row),
					staleShown: true
				}
			});
		}
		const nextItems = currentItems.filter((_, i) => i !== idx);
		const saved = await saveSection(
			env.DB,
			'teams',
			{ ...current, items: nextItems },
			viewer.id,
			note || `Removed ${team.name} from the website`,
			null,
			force ? undefined : base,
			page.id
		);
		redirect(303, `/handbook/${page.slug}?ok=${saved ? 'site-saved' : 'site-unchanged'}#team-website`);
	}

	const raw = str(form.data, 100_000);
	let input: unknown;
	try {
		input = JSON.parse(raw);
	} catch {
		input = null;
	}
	const fallbackData = {
		k: idx >= 0 ? String(currentItems[idx].k ?? '') : slugify(team.name),
		line: idx >= 0 ? String(currentItems[idx].line ?? '') : '',
		goals: idx >= 0 && Array.isArray(currentItems[idx].goals) ? currentItems[idx].goals.map(String) : [],
		code: idx >= 0 && Array.isArray(currentItems[idx].code) ? currentItems[idx].code.map(String) : [],
		...(canManageSite ? { shared: currentShared } : {})
	};
	if (!input || typeof input !== 'object' || Array.isArray(input)) {
		return fail(400, {
			teamWebsite: {
				data: fallbackData,
				errors: ['The editor needs JavaScript turned on to save.'],
				note: '',
				stale: undefined,
				staleShown: false
			}
		});
	}

	const baseSection = SECTIONS.find((s) => s.key === 'teams')!;
	const effSection = applySectionOverrides(baseSection, config);
	const fields = singleTeamFields(effSection);
	const sharedFields = sharedTeamsFields(effSection);
	const errors: string[] = [];
	const coerced = coerce(fields, input, errors);
	const inputObj = input as Data;
	const coercedShared =
		canManageSite && inputObj.shared && typeof inputObj.shared === 'object'
			? coerce(sharedFields, inputObj.shared, errors, 'Shared Teams page')
			: null;
	const k = String(coerced.k ?? fallbackData.k ?? slugify(team.name))
		.trim()
		.toLowerCase();
	if (k && !/^[a-z0-9-]+$/.test(k)) {
		errors.push('Key: use lowercase letters, numbers, and hyphens only (for example, automation).');
	}
	if (k && currentItems.some((item, i) => i !== idx && plain(item.k) === k)) {
		errors.push(`Key: another team already uses “${k}”.`);
	}
	const nextEntry: Data = {
		k,
		team: team.id,
		line: coerced.line,
		goals: coerced.goals,
		code: coerced.code
	};
	const nextItems = idx >= 0 ? currentItems.map((item, i) => (i === idx ? nextEntry : item)) : [...currentItems, nextEntry];
	const nextData: Data = { ...current, ...(coercedShared ?? {}), items: nextItems };
	const repeated = await repeatedSource(env.DB, page.slug, 'teams', current, nextData, isExec(viewer), { ignoreTeamId: team.id });
	if (repeated) errors.push(`“${repeated.fact}” already appears in ${repeated.title}. Use its source at ${repeated.href}.`);

	const formData = {
		k,
		line: String(coerced.line ?? ''),
		goals: Array.isArray(coerced.goals) ? (coerced.goals as string[]) : [],
		code: Array.isArray(coerced.code) ? (coerced.code as string[]) : [],
		...(canManageSite ? { shared: coercedShared ? readShared(coercedShared) : currentShared } : {})
	};
	if (errors.length) {
		return fail(400, {
			teamWebsite: { data: formData, errors, note, stale: undefined, staleShown: false }
		});
	}
	if ((row?.id ?? null) !== base && !force) {
		return fail(400, {
			teamWebsite: { data: formData, errors: [], note, stale: edit(row), staleShown: true }
		});
	}
	const saved = await saveSection(
		env.DB,
		'teams',
		nextData,
		viewer.id,
		note || `${idx >= 0 ? 'Updated' : 'Added'} ${team.name} on the website`,
		null,
		force ? undefined : base,
		page.id
	);
	redirect(303, `/handbook/${page.slug}?ok=${saved ? 'site-saved' : 'site-unchanged'}#team-website`);
}
