import { error } from '@sveltejs/kit';
import type { Edit, HistoryEntry, ShownChange } from '../site.ts';
import { all, first } from './db.ts';
import { id } from './form.ts';
import { repeatedSource } from './knowledge.ts';
import DEFAULTS from './site-defaults.ts';

type Data = Record<string, unknown>;
const defaults = DEFAULTS as unknown as Record<string, Data>;

export type Field =
	| { t: 'text' | 'long' | 'rich' | 'url' | 'date'; k: string; label: string; hint?: string; max?: number; optional?: boolean; format?: 'bold' | 'highlight' }
	| { t: 'number' | 'bool' | 'member' | 'team'; k: string; label: string; hint?: string; optional?: boolean }
	| { t: 'group'; k: string; label: string; fields: Field[] }
	| { t: 'list'; k: string; label: string; item: string; fields: Field[]; title?: string; hint?: string }
	| { t: 'strings'; k: string; label: string; item: string; hint?: string };
export type Section = { key: string; title: string; page: string; where: string; fields: Field[] };
export type VersionRow = { id: number; section: string; data: string; edited_by: number | null; edited_at: string; note: string; restored_from: number | null; name: string | null };
export type HubTeam = { id: number; name: string; heads: string[]; leads: { name: string; title: string }[] };
export type Change = { label: string; before: string; after: string };
export type TeamNames = Map<number, string>;

const f = (t: 'text' | 'long' | 'rich' | 'url' | 'date', k: string, label: string, optional = false, extra?: Partial<Field>): Field =>
	({ t, k, label, ...(optional ? { optional } : {}), ...extra } as Field);
const text = (k: string, label: string, opt = false) => f('text', k, label, opt);
const long = (k: string, label: string, opt = false) => f('long', k, label, opt);
const rich = (k: string, label: string, opt = false) => f('rich', k, label, opt);
const url = (k: string, label: string, opt = false) => f('url', k, label, opt);
const listF = (k: string, label: string, item: string, title: string, fields: Field[]): Field => ({ t: 'list', k, label, item, title, fields });
const sec = (key: string, title: string, page: string, where: string, fields: Field[]): Section => ({ key, title, page, where, fields });

export const SECTIONS: Section[] = [
	sec('club', 'Club basics', 'Every page', 'Name, university, motto, and home statement across the site and footer.', [
		text('name', 'Club name'), text('university', 'University'), { t: 'number', k: 'founded', label: 'Year founded' },
		f('text', 'motto', 'Motto', false, { hint: 'Select words and click Highlight to make them red.', format: 'highlight' }),
		rich('statement', 'Home statement', true)
	]),
	sec('links', 'Social links and contact', 'Every page', 'Footer links, contact, newsletter, and Member hub button.', [
		listF('social', 'Social links', 'link', 'name', [text('name', 'Name'), url('href', 'Link')]),
		text('contactHeading', 'Contact heading'), long('contactLede', 'Contact text'), text('email', 'Contact email'),
		text('newsletterHeading', 'Newsletter heading'), text('newsletterPlaceholder', 'Newsletter email box'),
		text('newsletterButton', 'Newsletter button'), text('newsletterDone', 'Newsletter thank-you'), text('newsletterError', 'Newsletter error'),
		text('hubLabel', 'Member hub button'), url('hubHref', 'Member hub link'), text('hubBlurb', 'Member hub tooltip')
	]),
	sec('pages', 'Page titles', 'Every page', 'Browser tabs and search descriptions.', [
		...(['home', 'hive', 'teams', 'events', 'partners'] as const).map((k): Field => ({ t: 'group', k, label: k[0].toUpperCase() + k.slice(1), fields: [text('title', 'Title'), text('blurb', 'One-line description')] })),
		{ t: 'group', k: 'join', label: 'Join', fields: [text('title', 'Title')] }
	]),
	sec('vision', 'Home headline', 'Home', 'Top headline and statement on the home page.', [
		f('text', 'label', 'Headline', false, { format: 'highlight' }), rich('text', 'Statement')
	]),
	sec('stats', 'Community numbers', 'Home', 'Community stats on the home page.', [
		listF('items', 'Numbers', 'number', 'label', [
			text('key', 'Key', true), { t: 'number', k: 'n', label: 'Number' }, { t: 'bool', k: 'approx', label: 'Approximate' },
			text('label', 'Label'), text('prose', 'In a sentence', true)
		])
	]),
	sec('press', 'Press feature', 'Home', 'News article card on the home page.', [
		text('eyebrow', 'Label'), text('name', 'Publication'), long('headline', 'Headline'),
		text('credit', 'Credit'), f('date', 'date', 'Date'), url('href', 'Article link'), text('cta', 'Button')
	]),
	sec('reasons', 'Why we started', 'Home', 'Numbered reasons on the home page.', [
		text('heading', 'Heading'),
		listF('items', 'Reasons', 'reason', 'title', [text('title', 'Title'), long('body', 'Text'), text('linkLabel', 'Link text', true), url('linkHref', 'Link', true)])
	]),
	sec('board', 'Board members', 'Home', 'Board cards on Home and office hours on Join.', [
		text('heading', 'Heading'),
		listF('members', 'Members', 'member', 'name', [
			{ t: 'member', k: 'member', label: 'Board member' }, text('title', 'Board title'),
			url('linkedin', 'LinkedIn'), url('officeHours', 'Office hours booking link'), url('photo', 'Photo', true), long('blurb', 'Blurb', true)
		])
	]),
	sec('project', 'Hive', 'Teams', 'Hive card on Home and the Hive page.', [
		text('title', 'Project name'), rich('goal', 'Goal'), text('semesterLabel', 'This semester heading'),
		{ t: 'strings', k: 'semester', label: 'This semester', item: 'goal' }, text('repoCta', 'Code link text'), url('repoHref', 'Code link')
	]),
	sec('teams', 'Project teams', 'Teams', 'Team picker, goals, and code folders on Teams.', [
		text('label', 'Label'), text('heading', 'Heading'), long('lede', 'Intro', true), text('goalsLabel', 'Goals heading'), text('codeLabel', 'Code heading'),
		listF('items', 'Teams', 'team', 'name', [
			text('k', 'Key'), { t: 'team', k: 'team', label: 'Hub team' }, long('line', 'Description', true),
			{ t: 'strings', k: 'goals', label: 'Goals this semester', item: 'goal' }, { t: 'strings', k: 'code', label: 'Code folders', item: 'folder' }
		])
	]),
	sec('events', 'Events', 'Events', 'Events page.', [
		text('heading', 'Heading'), long('lede', 'Intro'), text('upcomingLabel', 'Upcoming heading'), text('pastLabel', 'Past heading'),
		long('empty', 'When nothing is scheduled'), text('discordCta', 'Discord link text'),
		listF('recurring', 'Weekly & recurring sessions', 'session', 'name', [
			text('name', 'Name'), text('kind', 'Kind'), text('cadence', 'Schedule'), text('time', 'Time', true), text('location', 'Location', true), long('body', 'Description', true)
		]),
		listF('items', 'Events', 'event', 'name', [
			text('name', 'Name'), text('kind', 'Kind'), f('date', 'date', 'Date'), f('date', 'dateEnd', 'Last day', true), text('time', 'Time', true), text('location', 'Location', true), long('body', 'Description')
		])
	]),
	sec('join', 'Join', 'Join', 'Join page.', [
		text('heading', 'Heading'), long('lede', 'Intro'), long('eligibility', 'Who can join'),
		text('officeHoursHeading', 'Office hours heading'), text('officeHoursCta', 'Office hours button'),
		text('discordLabel', 'Discord card label'), text('discordTitle', 'Discord card title'),
		text('discordBody', 'Discord card text'), text('discordCta', 'Discord button'), url('discordHref', 'Discord link')
	]),
	sec('partners', 'Partners', 'Partners', 'Partners page.', [
		text('heading', 'Heading'), long('lede', 'Intro'),
		listF('ways', 'Ways to partner', 'way', 'title', [text('title', 'Title'), long('body', 'Text')]),
		text('supportersHeading', 'Supporters heading', true),
		listF('supporters', 'Supporters & advisors', 'supporter', 'name', [text('name', 'Name'), text('role', 'Role / support', true), long('body', 'Description', true)]),
		text('contactTitle', 'Contact card text')
	])
];

export const sectionByKey = (key: string) => SECTIONS.find((s) => s.key === key);
export const defaultsFor = (key: string): Data => structuredClone(defaults[key] ?? {});
const withDefaults = (key: string, data: Data): Data => ({ ...defaultsFor(key), ...data });

export async function latestRows(db: D1Database) {
	const rows = await all<VersionRow>(db, 'SELECT v.*, m.name FROM site_content_versions v LEFT JOIN members m ON m.id = v.edited_by WHERE v.id IN (SELECT MAX(id) FROM site_content_versions GROUP BY section)');
	return new Map(rows.map((r) => [r.section, r]));
}

export async function siteContent(db: D1Database) {
	const latest = await latestRows(db);
	const sections: Record<string, Data> = {};
	for (const s of SECTIONS) sections[s.key] = latest.has(s.key) ? withDefaults(s.key, JSON.parse(latest.get(s.key)!.data)) : defaultsFor(s.key);
	let version = 0, updatedAt: string | null = null;
	for (const r of latest.values()) {
		if (r.id > version) version = r.id;
		if (!updatedAt || r.edited_at > updatedAt) updatedAt = r.edited_at;
	}
	return { version, updatedAt, sections };
}

export async function hubTeams(db: D1Database): Promise<HubTeam[]> {
	const [teams, people] = await Promise.all([
		all<{ id: number; name: string }>(
			db,
			`SELECT t.id, t.name FROM teams t LEFT JOIN kb_pages p ON p.team_id = t.id AND p.removed_at = ''
			 WHERE t.kind = 'project' AND t.archived = 0 ORDER BY COALESCE(p.sort, 999999), t.name COLLATE NOCASE`
		).catch(() => all<{ id: number; name: string }>(db, "SELECT id, name FROM teams WHERE kind = 'project' AND archived = 0 ORDER BY name")),
		all<{ team_id: number; name: string; title: string; role: string; is_lead: number }>(
			db,
			`SELECT tm.team_id, m.name, tm.title, m.role, tm.is_lead FROM team_members tm JOIN members m ON m.id = tm.member_id
			 WHERE m.active = 1 AND (m.role = 'exec' OR tm.is_lead = 1) ORDER BY m.name`
		)
	]);
	return teams.map((t) => {
		const mine = people.filter((p) => p.team_id === t.id);
		return {
			...t,
			heads: mine.filter((p) => p.role === 'exec').map((p) => p.name),
			leads: mine.filter((p) => p.role !== 'exec' && p.is_lead).map((p) => ({ name: p.name, title: p.title }))
		};
	});
}

export async function teamNames(db: D1Database): Promise<TeamNames> {
	return new Map((await all<{ id: number; name: string }>(db, 'SELECT id, name FROM teams')).map((r) => [r.id, r.name]));
}

const plain = (s: unknown) => String(s ?? '').trim().toLowerCase();

export function withHubTeams(section: Data, teams: HubTeam[]): Data {
	const byId = new Map(teams.map((t) => [t.id, t])), rank = new Map(teams.map((t, i) => [t.id, i]));
	const items = ((section.items as Data[]) ?? [])
		.flatMap((item) => {
			const hub = byId.get(Number(item.team)) ?? teams.find((t) => [item.short, item.name, plain(item.name).replace(/ (team|agent)$/, '')].some((n) => plain(n) === plain(t.name)));
			if (!hub) return [];
			const { lead: _old, ...rest } = item;
			return [{ ...rest, team: hub.id, short: hub.name, name: / team$/i.test(hub.name) ? hub.name : `${hub.name} Team`, heads: hub.heads, leads: hub.leads }];
		})
		.sort((a, b) => (rank.get(Number(a.team)) ?? 999999) - (rank.get(Number(b.team)) ?? 999999));
	return { ...section, items };
}

export async function sectionData(db: D1Database, key: string) {
	const row = await first<VersionRow>(db, 'SELECT v.*, m.name FROM site_content_versions v LEFT JOIN members m ON m.id = v.edited_by WHERE v.section = ? ORDER BY v.id DESC LIMIT 1', key);
	return { row, data: row ? withDefaults(key, JSON.parse(row.data)) : defaultsFor(key) };
}

const PREV_SELECT = `SELECT v.*, m.name, (SELECT p.data FROM site_content_versions p WHERE p.section = v.section AND p.id < v.id ORDER BY p.id DESC LIMIT 1) AS prev FROM site_content_versions v LEFT JOIN members m ON m.id = v.edited_by`;
export const versionById = (db: D1Database, vid: number) => first<VersionRow & { prev: string | null }>(db, `${PREV_SELECT} WHERE v.id = ?`, vid);
export const history = (db: D1Database, opts: { section?: string; before?: number; limit: number }) =>
	all<VersionRow & { prev: string | null }>(db, `${PREV_SELECT} WHERE (?1 IS NULL OR v.section = ?1) AND (?2 IS NULL OR v.id < ?2) ORDER BY v.id DESC LIMIT ?3`, opts.section ?? null, opts.before ?? null, opts.limit);

export async function saveSection(db: D1Database, key: string, data: Data, memberId: number, note: string, restoredFrom: number | null = null, base?: number | null, targetPageId?: number | null) {
	const current = await sectionData(db, key);
	if (JSON.stringify(current.data) === JSON.stringify(data)) return null;
	if (restoredFrom !== null || note === 'Restored the original site text') {
		const owner = await first<{ slug: string }>(db, 'SELECT slug FROM kb_pages JOIN kb_website_fields ON page_id=id WHERE section=?', key);
		if (owner) {
			const shared = await repeatedSource(db, owner.slug, key, current.data, data, false);
			if (shared) error(409, `This version repeats content from ${shared.title}. Edit the source at ${shared.href}.`);
		}
	}
	const pageId =
		targetPageId ??
		(await first<{ page_id: number }>(db, 'SELECT page_id FROM kb_website_fields WHERE section = ?', key))?.page_id ??
		(await first<{ page_id: number }>(db, 'SELECT page_id FROM kb_revisions WHERE public_key = ? ORDER BY id DESC LIMIT 1', key))?.page_id ??
		(await first<{ page_id: number }>(db, "SELECT id AS page_id FROM kb_pages WHERE team_id IS NOT NULL AND removed_at = '' ORDER BY sort, id LIMIT 1"))?.page_id;
	if (!pageId) throw error(404, 'Not found');
	const row = await first<{ id: number }>(
		db,
		`INSERT INTO kb_revisions(page_id,public_key,public_version,body,edited_by,note,restored_public_version)
		 SELECT ?,?,(SELECT coalesce(max(public_version),0)+1 FROM kb_revisions),?,?,?,?
		 WHERE (SELECT max(id) FROM site_content_versions WHERE section = ?) IS ? RETURNING public_version AS id`,
		pageId, key, JSON.stringify(data), memberId, note, restoredFrom, key, base === undefined ? (current.row?.id ?? null) : base
	);
	if (!row) throw error(409, 'This entry changed. Reload to see the latest version.');
	if (key === 'board' && Array.isArray(data.members)) {
		const stmts = (data.members as Data[])
			.map((e) => [Number(e?.member), typeof e?.title === 'string' ? e.title.trim().slice(0, 60) : ''] as const)
			.filter(([mid]) => Number.isInteger(mid) && mid > 0)
			.map(([mid, title]) => db.prepare('UPDATE members SET title = ? WHERE id = ? AND title != ?').bind(title, mid, title));
		if (stmts.length) await db.batch(stmts);
	}
	return row.id;
}

const MAX: Record<string, number> = { text: 400, url: 1000, date: 10, long: 6000, rich: 6000 };
const clean = (s: string, max: number) => s.replace(/\r\n?/g, '\n').trim().slice(0, max);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const okHref = (s: string) => /^(https?:\/\/|mailto:|\/(?!\/)|#|\{\{[a-z_]+(:[^}]+)?\}\}$)/i.test(s);

export function coerce(fields: Field[], input: unknown, errors: string[], path = ''): Data {
	const src = input && typeof input === 'object' && !Array.isArray(input) ? (input as Data) : {};
	const out: Data = {};
	for (const f of fields) {
		const label = path ? `${path} › ${f.label}` : f.label, v = src[f.k];
		if (f.t === 'number') {
			const n = typeof v === 'number' ? v : Number(String(v ?? '').trim());
			if (String(v ?? '').trim() === '' || !Number.isFinite(n)) errors.push(`${label}: enter a number.`);
			out[f.k] = Number.isFinite(n) ? n : 0;
		} else if (f.t === 'bool') {
			out[f.k] = v === true || v === 'true' || v === 'on' || v === '1';
		} else if (f.t === 'member' || f.t === 'team') {
			const n = Number(v);
			out[f.k] = Number.isInteger(n) && n > 0 ? n : null;
			if (out[f.k] === null) errors.push(`${label}: choose a ${f.t}.`);
		} else if (f.t === 'group') {
			out[f.k] = coerce(f.fields, v, errors, label);
		} else if (f.t === 'list') {
			out[f.k] = (Array.isArray(v) ? v.slice(0, 80) : []).map((item, i) => {
				const title = item && typeof item === 'object' && f.title ? String((item as Data)[f.title] ?? '').trim() : '';
				return coerce(f.fields, item, errors, `${label} › ${title || `${cap(f.item)} ${i + 1}`}`);
			});
		} else if (f.t === 'strings') {
			out[f.k] = (Array.isArray(v) ? v : []).map((s) => clean(String(s ?? ''), MAX.text)).filter(Boolean).slice(0, 80);
		} else {
			const s = clean(typeof v === 'string' || typeof v === 'number' ? String(v) : '', MAX[f.t]);
			if (!s && !f.optional) errors.push(`${label}: can’t be empty.`);
			else if (s && f.t === 'url' && !okHref(s)) errors.push(`${label}: use a link starting with https://, mailto: or /.`);
			else if (s && f.t === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(s)) errors.push(`${label}: use a valid date.`);
			out[f.k] = s;
		}
	}
	return out;
}

const showVal = (f: Field, v: unknown, teams: TeamNames) =>
	f.t === 'team' && v != null ? (teams.get(Number(v)) ?? `Team ${v}`) : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v == null ? '' : String(v);

function summary(fields: Field[], d: Data, teams: TeamNames): string {
	return fields.flatMap((f) => {
		const v = d?.[f.k];
		if (f.t === 'group') return [summary(f.fields, (v as Data) ?? {}, teams)];
		if (f.t === 'list') return ((v as Data[]) ?? []).map((it) => `${f.label}: ${summary(f.fields, it, teams).replace(/\n/g, ', ')}`);
		if (f.t === 'strings') return [`${f.label}: ${((v as string[]) ?? []).join(', ')}`];
		const sv = showVal(f, v, teams);
		return sv ? [`${f.label}: ${sv}`] : [];
	}).filter(Boolean).join('\n');
}

export function diffSection(section: Section, before: Data, after: Data, teams: TeamNames = new Map()): Change[] {
	const out: Change[] = [];
	const walk = (fields: Field[], a: Data, b: Data, path: string) => {
		for (const f of fields) {
			const label = path ? `${path} › ${f.label}` : f.label;
			const [x, y] = [a?.[f.k], b?.[f.k]];
			if (f.t === 'group') walk(f.fields, (x as Data) ?? {}, (y as Data) ?? {}, label);
			else if (f.t === 'list') {
				const [la, lb] = [(x as Data[]) ?? [], (y as Data[]) ?? []];
				const key = (d: Data) => (f.title ? String(d?.[f.title] ?? '').trim() : '');
				const titleOf = (d: Data, i: number) => key(d) || `${cap(f.item)} ${i + 1}`;
				const uniq = (xs: Data[]) => xs.map(key).every((k, i, ks) => k && ks.indexOf(k) === i);
				const pairs: [number | null, number | null][] = [], usedB = new Set<number>(), unA: number[] = [];
				if (f.title && uniq(la) && uniq(lb)) {
					la.forEach((d, i) => {
						const j = lb.findIndex((e) => key(e) === key(d));
						j >= 0 ? (pairs.push([i, j]), usedB.add(j)) : unA.push(i);
					});
				} else la.forEach((_, i) => unA.push(i));
				const restB = lb.map((_, j) => j).filter((j) => !usedB.has(j));
				unA.forEach((i, n) => pairs.push([i, restB[n] ?? null]));
				restB.slice(unA.length).forEach((j) => pairs.push([null, j]));
				for (const [i, j] of pairs) {
					if (i !== null && j !== null) walk(f.fields, la[i], lb[j], `${label} › ${titleOf(lb[j], j)}`);
					else if (j !== null) out.push({ label: `${label} › Added ${f.item}`, before: '', after: summary(f.fields, lb[j], teams) });
					else if (i !== null) out.push({ label: `${label} › Removed ${f.item}`, before: summary(f.fields, la[i], teams), after: '' });
				}
				const order = (xs: Data[]) => xs.map(key).filter((k) => la.some((d) => key(d) === k) && lb.some((d) => key(d) === k));
				if (f.title && uniq(la) && uniq(lb) && order(la).join('\0') !== order(lb).join('\0')) {
					out.push({ label: `${label} › Order`, before: la.map(titleOf).join('\n'), after: lb.map(titleOf).join('\n') });
				}
			} else if (f.t === 'strings') {
				const [s, t] = [((x as string[]) ?? []).join('\n'), ((y as string[]) ?? []).join('\n')];
				if (s !== t) out.push({ label, before: s, after: t });
			} else {
				const [sx, sy] = [showVal(f, x, teams), showVal(f, y, teams)];
				if (sx !== sy) out.push({ label, before: sx, after: sy });
			}
		}
	};
	walk(section.fields, before, after, '');
	return out;
}

export function wordDiff(a: string, b: string): { t: 'same' | 'del' | 'ins'; s: string }[] {
	const [x, y] = [a.split(/(\s+)/), b.split(/(\s+)/)];
	if (x.length * y.length > 400_000) return [{ t: 'del', s: a }, { t: 'ins', s: b }];
	const L = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
	for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
	const out: { t: 'same' | 'del' | 'ins'; s: string }[] = [];
	const push = (t: 'same' | 'del' | 'ins', s: string) => (out.at(-1)?.t === t ? (out.at(-1)!.s += s) : out.push({ t, s }));
	let [i, j] = [0, 0];
	while (i < x.length && j < y.length) x[i] === y[j] ? (push('same', x[i++]), j++) : L[i + 1][j] >= L[i][j + 1] ? push('del', x[i++]) : push('ins', y[j++]);
	while (i < x.length) push('del', x[i++]);
	while (j < y.length) push('ins', y[j++]);
	return out;
}

export const edit = (row?: VersionRow | null): Edit => (row ? { id: row.id, name: row.name, edited_at: row.edited_at } : null);

export function changesOf(r: VersionRow & { prev: string | null }, teams: TeamNames): ShownChange[] {
	const section = sectionByKey(r.section);
	if (!section) return [];
	const before = r.prev ? withDefaults(r.section, JSON.parse(r.prev)) : defaultsFor(r.section);
	return diffSection(section, before, withDefaults(r.section, JSON.parse(r.data)), teams).map((ch) => ({
		...ch, parts: ch.before && ch.after ? wordDiff(ch.before, ch.after) : []
	}));
}

export async function loadHistory(db: D1Database, url: URL, section?: Section) {
	const before = id(url.searchParams.get('before')) ?? undefined;
	const [rows, latest, teams] = await Promise.all([history(db, { section: section?.key, before, limit: 26 }), latestRows(db), teamNames(db)]);
	const entries: HistoryEntry[] = rows.slice(0, 25).map((r) => {
		const changes = changesOf(r, teams);
		return {
			id: r.id, section: r.section, sectionTitle: sectionByKey(r.section)?.title ?? r.section,
			name: r.name, edited_at: r.edited_at, note: r.note, restored_from: r.restored_from,
			live: latest.get(r.section)?.id === r.id, total: changes.length, changes: changes.slice(0, 12)
		};
	});
	return { entries, more: rows.length > 25, before: before ?? null };
}
