import { fail, redirect } from '@sveltejs/kit';
import { diffHunks, diffLines, type KbBlockNode, type KbFieldNode, type KbPageNode, type KbSectionNode, type KbStructureDocument, type KbTerminology } from '../site.ts';
import { isExec } from '../perm.ts';
import type { Env, Viewer } from '../types.ts';
import { all, first, nowIso } from './db.ts';
import { str, type FormData } from './form.ts';
import { checkCommit, signCommit, slugify, type Audience, type CommitEntry, type KbPage } from './knowledge.ts';
import { SECTIONS, type Field, type Section } from './site.ts';

export type { KbBlockNode, KbFieldNode, KbPageNode, KbSectionNode, KbStructureDocument, KbTerminology };
export type KbBlockOverride = { title?: string; where?: string; fields?: KbFieldNode[] };
export type KbConfig = { terminology: KbTerminology; sectionOrder: string[]; sectionDescriptions: Map<string, string>; blockOverrides: Map<string, KbBlockOverride> };
export type StructureApplyResult = { ok: true; commitHash: string; summary: string } | { ok: false; errors: string[]; stale?: boolean };

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const RESERVED = new Set(['constitution', 'new', 'structure']);

export const DEFAULT_TERMINOLOGY: KbTerminology = { hubLabel: 'Knowledge base', sectionLabel: 'Section', pageLabel: 'Page', blockLabel: 'Block', fieldLabel: 'Field' };
const emptyConfig = (): KbConfig => ({ terminology: { ...DEFAULT_TERMINOLOGY }, sectionOrder: [], sectionDescriptions: new Map(), blockOverrides: new Map() });
const cleanLabel = (v: unknown, fb: string, max = 40) => (typeof v === 'string' && v.trim().slice(0, max)) || fb;

export const fieldNodesFromSchema = (fields: Field[]): KbFieldNode[] =>
	fields.map((f) => ({ k: f.k, label: f.label, ...('hint' in f && f.hint ? { hint: f.hint } : {}), ...('fields' in f && f.fields ? { fields: fieldNodesFromSchema(f.fields) } : {}) }));

export function applyFieldOverrides(fields: Field[], overrides?: KbFieldNode[]): Field[] {
	if (!overrides?.length) return fields;
	const map = new Map(overrides.map((o) => [o.k, o]));
	return fields.map((f) => {
		const ov = map.get(f.k);
		if (!ov) return f;
		const copy: Record<string, unknown> = { ...f };
		if (typeof ov.label === 'string' && ov.label.trim()) copy.label = ov.label.trim().slice(0, 120);
		if (typeof ov.hint === 'string') ov.hint.trim() ? (copy.hint = ov.hint.trim().slice(0, 300)) : delete copy.hint;
		if ('fields' in f && f.fields && ov.fields) copy.fields = applyFieldOverrides(f.fields, ov.fields);
		return copy as Field;
	});
}

export function applySectionOverrides(section: Section, config: KbConfig): Section {
	const ov = config.blockOverrides.get(section.key);
	return ov ? { ...section, title: ov.title?.trim() || section.title, where: ov.where ?? section.where, fields: applyFieldOverrides(section.fields, ov.fields) } : section;
}

function parseConfigFromJson(raw: string): KbConfig {
	const cfg = emptyConfig();
	let obj: Record<string, unknown>;
	try { obj = JSON.parse(raw); if (!obj || typeof obj !== 'object') return cfg; } catch { return cfg; }
	if (obj.terminology && typeof obj.terminology === 'object') {
		const t = obj.terminology as Record<string, unknown>;
		cfg.terminology = Object.fromEntries((Object.keys(DEFAULT_TERMINOLOGY) as (keyof KbTerminology)[]).map((k) => [k, cleanLabel(t[k], DEFAULT_TERMINOLOGY[k])])) as KbTerminology;
	}
	for (const sec of Array.isArray(obj.sections) ? obj.sections : []) {
		if (!sec || typeof sec !== 'object') continue;
		const s = sec as Record<string, unknown>, name = typeof s.name === 'string' ? s.name.trim() : '';
		if (!name) continue;
		cfg.sectionOrder.push(name);
		if (typeof s.description === 'string' && s.description.trim()) cfg.sectionDescriptions.set(name, s.description.trim().slice(0, 300));
		for (const pg of Array.isArray(s.pages) ? s.pages : []) {
			const blks = pg && typeof pg === 'object' && Array.isArray((pg as Record<string, unknown>).blocks) ? ((pg as Record<string, unknown>).blocks as unknown[]) : [];
			for (const blk of blks) {
				if (!blk || typeof blk !== 'object') continue;
				const b = blk as Record<string, unknown>, key = typeof b.key === 'string' ? b.key.trim() : '';
				if (key) cfg.blockOverrides.set(key, { title: typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 120) : undefined, where: typeof b.where === 'string' ? b.where.trim().slice(0, 400) : undefined, fields: Array.isArray(b.fields) ? (b.fields as KbFieldNode[]) : undefined });
			}
		}
	}
	return cfg;
}

export const loadKbConfig = (db: D1Database) =>
	first<{ body: string }>(db, 'SELECT body FROM kb_structure_revisions ORDER BY id DESC LIMIT 1').then((r) => (r ? parseConfigFromJson(r.body) : emptyConfig())).catch(() => emptyConfig());

export async function buildStructureDocument(db: D1Database): Promise<KbStructureDocument> {
	const [pages, links, config] = await Promise.all([
		all<KbPage>(db, "SELECT p.id, p.slug, p.title, p.area, p.team_id, p.audience, p.sort FROM kb_pages p LEFT JOIN teams t ON t.id = p.team_id WHERE p.removed_at = '' AND (p.team_id IS NULL OR t.archived = 0) ORDER BY p.sort, p.title"),
		all<{ section: string; page_id: number; sort: number }>(db, 'SELECT section, page_id, sort FROM kb_website_fields ORDER BY sort, section').catch(() => all<{ section: string; page_id: number }>(db, 'SELECT section, page_id FROM kb_website_fields').then((rs) => rs.map((r, i) => ({ ...r, sort: i * 10 })))),
		loadKbConfig(db)
	]);
	const schemaByKey = new Map(SECTIONS.map((s) => [s.key, s])), blocksByPage = new Map<number, KbBlockNode[]>();
	for (const l of links) {
		const base = schemaByKey.get(l.section);
		if (!base) continue;
		const eff = applySectionOverrides(base, config);
		(blocksByPage.get(l.page_id) ?? blocksByPage.set(l.page_id, []).get(l.page_id)!).push({ key: eff.key, title: eff.title, where: eff.where, fields: fieldNodesFromSchema(eff.fields) });
	}
	const makeSec = (name: string): KbSectionNode => ({ name, ...(config.sectionDescriptions.get(name) ? { description: config.sectionDescriptions.get(name) } : {}), pages: [] });
	const bySec = new Map<string, KbSectionNode>(config.sectionOrder.map((name) => [name, makeSec(name)]));
	for (const p of pages) {
		const name = p.area || (p.team_id !== null ? 'Teams' : 'Other');
		(bySec.get(name) ?? bySec.set(name, makeSec(name)).get(name)!).pages.push({ id: p.id, slug: p.slug, title: p.title, audience: p.audience, ...(p.team_id !== null ? { teamId: p.team_id } : {}), blocks: blocksByPage.get(p.id) ?? [] });
	}
	return { terminology: config.terminology, sections: [...bySec.values()].filter((s) => s.pages.length > 0 || config.sectionOrder.includes(s.name)) };
}

export const structureHash = async (i: { parentHash: string; editedBy: number | null; editedAt: string; note: string; body: string }) =>
	hex(await crypto.subtle.digest('SHA-256', enc.encode(['kb-structure-v1', i.parentHash, String(i.editedBy ?? 0), i.editedAt, i.note, i.body].join('\n\0\n'))));

export const latestStructureCommit = (db: D1Database) =>
	first<{ id: number; commit_hash: string }>(db, 'SELECT id, commit_hash FROM kb_structure_revisions ORDER BY id DESC LIMIT 1').catch(() => null);

export function structureCommitInput(rawJson: string, note: string): { canonical: string; note: string } | { error: string } {
	try {
		const parsed = JSON.parse(rawJson);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'Root value must be a JSON object with "terminology" and "sections".' };
		return { canonical: JSON.stringify(parsed, null, 2), note: note.trim().slice(0, 200) || 'Updated knowledge base structure' };
	} catch (e) { return { error: `Invalid JSON: ${e instanceof Error ? e.message : 'syntax error'}` }; }
}

function sanitizeFields(raw: unknown, schemaFields: Field[], path: string, errors: string[]): KbFieldNode[] {
	if (raw === undefined) return fieldNodesFromSchema(schemaFields);
	if (!Array.isArray(raw)) return (errors.push(`${path}.fields must be an array.`), fieldNodesFromSchema(schemaFields));
	const byKey = new Map(raw.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as Record<string, unknown>).k === 'string').map((o) => [String(o.k).trim(), o]));
	return schemaFields.map((sf) => {
		const ov = byKey.get(sf.k);
		const node: KbFieldNode = { k: sf.k, label: ov && typeof ov.label === 'string' && ov.label.trim() ? ov.label.trim().slice(0, 120) : sf.label };
		const hint = ov && typeof ov.hint === 'string' ? ov.hint.trim().slice(0, 300) : 'hint' in sf ? sf.hint : undefined;
		if (hint) node.hint = hint;
		if ('fields' in sf && sf.fields) node.fields = sanitizeFields(ov?.fields, sf.fields, `${path}.${sf.k}`, errors);
		return node;
	});
}

export async function applyStructureJson(db: D1Database, secret: string, viewer: Pick<Viewer, 'id'>, rawJson: string, note: string, opts: { base?: number | null } = {}): Promise<StructureApplyResult> {
	const input = structureCommitInput(rawJson, note);
	if ('error' in input) return { ok: false, errors: [input.error] };
	const root = JSON.parse(input.canonical) as Record<string, unknown>, latestBefore = await latestStructureCommit(db);
	if (opts.base !== undefined && (latestBefore?.id ?? 0) !== (opts.base ?? 0)) return { ok: false, stale: true, errors: ['Someone else changed the structure while you were editing. Reload and try again.'] };
	if (!Array.isArray(root.sections) || !root.sections.length) return { ok: false, errors: ['"sections" must be a non-empty array.'] };

	const [existingPages, existingLinks, existingTeams] = await Promise.all([
		all<KbPage & { removed_at: string }>(db, 'SELECT id, slug, title, area, team_id, audience, sort, removed_at FROM kb_pages'),
		all<{ section: string; page_id: number }>(db, 'SELECT section, page_id FROM kb_website_fields'),
		all<{ id: number; name: string; kind: string; archived: number }>(db, 'SELECT id, name, kind, archived FROM teams')
	]);
	const pageById = new Map(existingPages.map((p) => [p.id, p])), teamById = new Map(existingTeams.map((t) => [t.id, t]));
	const activeBySlug = new Map(existingPages.filter((p) => !p.removed_at).map((p) => [p.slug, p])), schemaByKey = new Map(SECTIONS.map((s) => [s.key, s]));
	const errors: string[] = [], [seenSecs, seenSlugs, seenIds, seenBlocks] = [new Set<string>(), new Set<string>(), new Set<number>(), new Set<string>()];
	const planned: { existing: (KbPage & { removed_at: string }) | null; slug: string; title: string; area: string; audience: Audience; sort: number; removed: boolean; blocks: KbBlockNode[] }[] = [];
	let sortCounter = 10;

	for (let si = 0; si < root.sections.length; si++) {
		const sec = root.sections[si] as Record<string, unknown>;
		const secName = sec && typeof sec === 'object' && typeof sec.name === 'string' ? sec.name.trim().slice(0, 60) : '';
		if (!secName) { errors.push(`sections[${si}].name is required.`); continue; }
		if (seenSecs.has(secName.toLowerCase())) { errors.push(`Duplicate section name “${secName}”.`); continue; }
		seenSecs.add(secName.toLowerCase());
		if (!Array.isArray(sec.pages)) { errors.push(`sections[${si}].pages must be an array.`); continue; }
		for (let pi = 0; pi < sec.pages.length; pi++) {
			const pObj = sec.pages[pi] as Record<string, unknown>, pPath = `sections[${si}].pages[${pi}]`;
			const title = pObj && typeof pObj === 'object' && typeof pObj.title === 'string' ? pObj.title.trim().slice(0, 120) : '';
			if (!title) { errors.push(`${pPath}.title is required.`); continue; }
			const rawId = typeof pObj.id === 'number' && Number.isInteger(pObj.id) ? pObj.id : undefined;
			const slug = typeof pObj.slug === 'string' && pObj.slug.trim() ? slugify(pObj.slug.trim()) : slugify(title);
			if (!slug || RESERVED.has(slug)) { errors.push(`${pPath}.slug “${String(pObj.slug ?? '')}” is reserved or invalid.`); continue; }
			const existing = (rawId ? pageById.get(rawId) : undefined) ?? activeBySlug.get(slug) ?? null;
			if (existing) {
				if (seenIds.has(existing.id)) { errors.push(`${pPath} references page id ${existing.id} more than once.`); continue; }
				seenIds.add(existing.id);
			}
			if (seenSlugs.has(slug)) { errors.push(`Duplicate page slug “${slug}”.`); continue; }
			seenSlugs.add(slug);
			const owner = existingPages.find((p) => p.slug === slug);
			if (owner && owner.id !== existing?.id) { errors.push(`Slug “${slug}” is already used by another page (id ${owner.id}).`); continue; }
			const audience: Audience = pObj.audience === 'execs' ? 'execs' : 'members', removed = pObj.removed === true;
			const rawBlocks = pObj.blocks === undefined ? [] : pObj.blocks;
			if (!Array.isArray(rawBlocks)) { errors.push(`${pPath}.blocks must be an array.`); continue; }
			const normBlocks: KbBlockNode[] = [];
			for (let bi = 0; bi < rawBlocks.length; bi++) {
				const bObj = rawBlocks[bi] as Record<string, unknown>, key = bObj && typeof bObj === 'object' && typeof bObj.key === 'string' ? bObj.key.trim() : '';
				const base = schemaByKey.get(key);
				if (!base) { errors.push(`${pPath}.blocks[${bi}].key “${key}” is not recognized.`); continue; }
				if (seenBlocks.has(key)) { errors.push(`Block “${key}” appears more than once.`); continue; }
				seenBlocks.add(key);
				if (audience === 'execs') { errors.push(`Page “${title}” is execs-only so it cannot hold public block “${key}”.`); continue; }
				if (removed) { errors.push(`Cannot remove page “${title}” while it holds public block “${key}”.`); continue; }
				normBlocks.push({ key, title: typeof bObj.title === 'string' && bObj.title.trim() ? bObj.title.trim().slice(0, 120) : base.title, where: typeof bObj.where === 'string' ? bObj.where.trim().slice(0, 400) : base.where, fields: sanitizeFields(bObj.fields, base.fields, `${pPath}.blocks[${bi}]`, errors) });
			}
			if (removed && existing?.team_id) { errors.push(`Cannot remove team page “${title}”.`); continue; }
			planned.push({ existing, slug, title, area: secName, audience, sort: sortCounter, removed, blocks: normBlocks });
			sortCounter += 10;
		}
	}

	for (const reqKey of new Set(existingLinks.map((l) => l.section))) if (!seenBlocks.has(reqKey)) errors.push(`Public website block “${reqKey}” is missing.`);
	const plannedTeamIds = new Set(planned.filter((p) => p.existing?.team_id != null && !p.removed).map((p) => p.existing!.team_id!));
	const seenTeamNames = new Map(existingTeams.filter((t) => !plannedTeamIds.has(t.id)).map((t) => [t.name.toLowerCase(), t.id]));
	for (const p of planned) {
		const tid = p.existing?.team_id;
		if (tid == null || p.removed) continue;
		const k = p.title.toLowerCase();
		if (seenTeamNames.has(k) && seenTeamNames.get(k) !== tid) errors.push(`Team name “${p.title}” is already used by another team.`);
		else seenTeamNames.set(k, tid);
	}
	if (errors.length) return { ok: false, errors };

	const tmpStmts: D1PreparedStatement[] = [];
	for (const p of planned) {
		if (!p.existing) continue;
		if (p.existing.slug !== p.slug) tmpStmts.push(db.prepare('UPDATE kb_pages SET slug = ? WHERE id = ?').bind(`__tmp_${p.existing.id}_${crypto.randomUUID().slice(0, 8)}`, p.existing.id));
		if (p.existing.team_id != null && !p.removed && teamById.get(p.existing.team_id)?.name.toLowerCase() !== p.title.toLowerCase()) tmpStmts.push(db.prepare('UPDATE teams SET name = ? WHERE id = ?').bind(`__tmp_team_${p.existing.team_id}_${crypto.randomUUID().slice(0, 8)}`, p.existing.team_id));
	}
	if (tmpStmts.length) await db.batch(tmpStmts);

	const finalPageIds = new Map<string, number>(), writeStmts: D1PreparedStatement[] = [];
	let [created, updated, removed] = [0, 0, 0];
	for (const p of planned) {
		if (p.existing) {
			if (p.removed) (writeStmts.push(db.prepare('UPDATE kb_pages SET removed_at = ? WHERE id = ?').bind(nowIso(), p.existing.id)), removed++);
			else {
				writeStmts.push(db.prepare('UPDATE kb_pages SET slug = ?, title = ?, area = ?, audience = ?, sort = ?, removed_at = ? WHERE id = ?').bind(p.slug, p.title, p.area, p.audience, p.sort, '', p.existing.id));
				if (p.existing.team_id != null) {
					const nextKind = p.audience === 'execs' ? 'exec' : 'project';
					writeStmts.push(db.prepare('UPDATE teams SET name = ?, kind = ? WHERE id = ? AND (name != ? OR kind != ?)').bind(p.title, nextKind, p.existing.team_id, p.title, nextKind));
				}
				finalPageIds.set(p.slug, p.existing.id);
				updated++;
			}
		} else if (!p.removed) {
			const row = await first<{ id: number }>(db, 'INSERT INTO kb_pages (slug, title, area, team_id, audience, sort, created_by) VALUES (?, ?, ?, NULL, ?, ?, ?) RETURNING id', p.slug, p.title, p.area, p.audience, p.sort, viewer.id);
			if (row) (finalPageIds.set(p.slug, row.id), created++);
		}
	}
	if (writeStmts.length) await db.batch(writeStmts);

	const blockStmts = planned.filter((p) => !p.removed && finalPageIds.has(p.slug)).flatMap((p) => p.blocks.map((b, idx) => db.prepare('INSERT INTO kb_website_fields (section, page_id, sort) VALUES (?, ?, ?) ON CONFLICT(section) DO UPDATE SET page_id = excluded.page_id, sort = excluded.sort').bind(b.key, finalPageIds.get(p.slug)!, (idx + 1) * 10)));
	if (blockStmts.length) await db.batch(blockStmts);

	const parentHash = latestBefore?.commit_hash ?? '', editedAt = nowIso();
	const commitHash = await structureHash({ parentHash, editedBy: viewer.id, editedAt, note: input.note, body: input.canonical });
	const signature = await signCommit(secret, commitHash, viewer.id, editedAt);
	await db.prepare('INSERT INTO kb_structure_revisions (body, edited_by, edited_at, note, commit_hash, parent_hash, signature) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(input.canonical, viewer.id, editedAt, input.note, commitHash, parentHash, signature).run();
	return { ok: true, commitHash, summary: [`${updated} updated`, created ? `${created} created` : '', removed ? `${removed} removed` : ''].filter(Boolean).join(', ') };
}

export async function structureCommitLog(db: D1Database, secret: string, limit = 25): Promise<CommitEntry[]> {
	type Row = { id: number; body: string; edited_by: number | null; edited_at: string; note: string; commit_hash: string; parent_hash: string; signature: string; name: string | null };
	const rows = await all<Row>(db, 'SELECT r.id, r.body, r.edited_by, r.edited_at, r.note, r.commit_hash, r.parent_hash, r.signature, m.name FROM kb_structure_revisions r LEFT JOIN members m ON m.id = r.edited_by ORDER BY r.id DESC LIMIT ?', limit + 1).catch(() => [] as Row[]);
	return Promise.all(rows.slice(0, limit).map(async (row, idx) => {
		const prev = rows[idx + 1] ?? null;
		const expectedHash = await structureHash({ parentHash: row.parent_hash, editedBy: row.edited_by, editedAt: row.edited_at, note: row.note, body: row.body });
		const status = await checkCommit(row, prev?.commit_hash ?? '', expectedHash, secret);
		const { added, removed, lines } = diffLines(prev?.body ?? '', row.body);
		return { id: row.id, shortHash: row.commit_hash ? row.commit_hash.slice(0, 7) : `s${row.id}`, commitHash: row.commit_hash, parentHash: row.parent_hash, status, edited_at: row.edited_at, edited_by: row.edited_by, name: row.name, note: row.note, added, removed, hunks: diffHunks(lines) };
	}));
}

export async function saveLayout(form: FormData, env: Env, v: Viewer, _url: URL, back: (json: unknown) => string) {
	if (!isExec(v)) redirect(303, '/handbook?error=forbidden');
	const raw = str(form.json, 500_000), note = str(form.note, 200);
	const res = await applyStructureJson(env.DB, env.APP_SECRET, v, raw, note, { base: Number(str(form.base)) || 0 });
	if (!res.ok) return fail(400, { layoutErrors: res.errors, layoutDraft: raw, layoutNote: note });
	let doc: unknown = null;
	try { doc = JSON.parse(raw); } catch {}
	const dest = back(doc);
	redirect(303, `${dest}${dest.includes('?') ? '&' : '?'}ok=saved`);
}
