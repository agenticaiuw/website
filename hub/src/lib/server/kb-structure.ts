import { diffHunks, diffLines } from '../diff.ts';
import type { Viewer } from '../types.ts';
import { all, first, nowIso } from './db.ts';
import { checkCommit, signCommit, signerKeys, type CommitEntry, type CommitProof, type SignerColumns } from './kb-commits.ts';
import { slugify, type Audience, type KbPage } from './knowledge.ts';
import { freshSignedAt, verifyCommitProof } from './passkeys.ts';
import { SECTIONS, type Field, type Section } from './site/schema.ts';

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

const RESERVED_SLUGS = new Set(['constitution', 'new', 'structure']);

import type { KbBlockNode, KbFieldNode, KbPageNode, KbSectionNode, KbStructureDocument, KbTerminology } from '../kb-doc.ts';
export type { KbBlockNode, KbFieldNode, KbPageNode, KbSectionNode, KbStructureDocument, KbTerminology };

export const DEFAULT_TERMINOLOGY: KbTerminology = {
	hubLabel: 'Knowledge base',
	sectionLabel: 'Section',
	pageLabel: 'Page',
	blockLabel: 'Block',
	fieldLabel: 'Field'
};

export type KbBlockOverride = {
	title?: string;
	where?: string;
	fields?: KbFieldNode[];
};

export type KbConfig = {
	terminology: KbTerminology;
	sectionOrder: string[];
	sectionDescriptions: Map<string, string>;
	blockOverrides: Map<string, KbBlockOverride>;
};

const emptyConfig = (): KbConfig => ({
	terminology: { ...DEFAULT_TERMINOLOGY },
	sectionOrder: [],
	sectionDescriptions: new Map(),
	blockOverrides: new Map()
});

function cleanLabel(v: unknown, fallback: string, max = 40): string {
	if (typeof v !== 'string') return fallback;
	const s = v.trim().slice(0, max);
	return s || fallback;
}

export function fieldNodesFromSchema(fields: Field[]): KbFieldNode[] {
	return fields.map((f) => {
		const node: KbFieldNode = { k: f.k, label: f.label };
		if ('hint' in f && f.hint) node.hint = f.hint;
		if ('fields' in f && f.fields) node.fields = fieldNodesFromSchema(f.fields);
		return node;
	});
}

export function applyFieldOverrides(fields: Field[], overrides?: KbFieldNode[]): Field[] {
	if (!overrides?.length) return fields;
	const map = new Map(overrides.map((o) => [o.k, o]));
	return fields.map((f) => {
		const ov = map.get(f.k);
		if (!ov) return f;
		const copy = { ...f } as Record<string, unknown>;
		if (typeof ov.label === 'string' && ov.label.trim()) copy.label = ov.label.trim().slice(0, 120);
		if (typeof ov.hint === 'string') {
			const h = ov.hint.trim().slice(0, 300);
			if (h) copy.hint = h;
			else delete copy.hint;
		}
		if ('fields' in f && f.fields && ov.fields) {
			copy.fields = applyFieldOverrides(f.fields, ov.fields);
		}
		return copy as Field;
	});
}

export function applySectionOverrides(section: Section, config: KbConfig): Section {
	const ov = config.blockOverrides.get(section.key);
	if (!ov) return section;
	return {
		...section,
		title: ov.title?.trim() || section.title,
		where: ov.where !== undefined ? ov.where : section.where,
		fields: applyFieldOverrides(section.fields, ov.fields)
	};
}

function parseConfigFromJson(raw: string): KbConfig {
	const cfg = emptyConfig();
	let doc: unknown;
	try {
		doc = JSON.parse(raw);
	} catch {
		return cfg;
	}
	if (!doc || typeof doc !== 'object') return cfg;
	const obj = doc as Record<string, unknown>;
	if (obj.terminology && typeof obj.terminology === 'object') {
		const t = obj.terminology as Record<string, unknown>;
		cfg.terminology = {
			hubLabel: cleanLabel(t.hubLabel, DEFAULT_TERMINOLOGY.hubLabel),
			sectionLabel: cleanLabel(t.sectionLabel, DEFAULT_TERMINOLOGY.sectionLabel),
			pageLabel: cleanLabel(t.pageLabel, DEFAULT_TERMINOLOGY.pageLabel),
			blockLabel: cleanLabel(t.blockLabel, DEFAULT_TERMINOLOGY.blockLabel),
			fieldLabel: cleanLabel(t.fieldLabel, DEFAULT_TERMINOLOGY.fieldLabel)
		};
	}
	if (Array.isArray(obj.sections)) {
		for (const sec of obj.sections) {
			if (!sec || typeof sec !== 'object') continue;
			const s = sec as Record<string, unknown>;
			const name = typeof s.name === 'string' ? s.name.trim() : '';
			if (!name) continue;
			cfg.sectionOrder.push(name);
			if (typeof s.description === 'string' && s.description.trim()) {
				cfg.sectionDescriptions.set(name, s.description.trim().slice(0, 300));
			}
			if (!Array.isArray(s.pages)) continue;
			for (const pg of s.pages) {
				if (!pg || typeof pg !== 'object') continue;
				const p = pg as Record<string, unknown>;
				if (!Array.isArray(p.blocks)) continue;
				for (const blk of p.blocks) {
					if (!blk || typeof blk !== 'object') continue;
					const b = blk as Record<string, unknown>;
					const key = typeof b.key === 'string' ? b.key.trim() : '';
					if (!key) continue;
					cfg.blockOverrides.set(key, {
						title: typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 120) : undefined,
						where: typeof b.where === 'string' ? b.where.trim().slice(0, 400) : undefined,
						fields: Array.isArray(b.fields) ? (b.fields as KbFieldNode[]) : undefined
					});
				}
			}
		}
	}
	return cfg;
}

/** Loads the latest KB structure config (terminology, section order/descriptions, block & field overrides). */
export async function loadKbConfig(db: D1Database): Promise<KbConfig> {
	try {
		const row = await first<{ body: string }>(db, 'SELECT body FROM kb_structure_revisions ORDER BY id DESC LIMIT 1');
		return row ? parseConfigFromJson(row.body) : emptyConfig();
	} catch {
		return emptyConfig();
	}
}

/** Builds the live canonical JSON structure of the entire Knowledge Base for the admin JSON editor. */
export async function buildStructureDocument(db: D1Database): Promise<KbStructureDocument> {
	const [pages, links, config] = await Promise.all([
		all<KbPage>(
			db,
			`SELECT p.id, p.slug, p.title, p.area, p.team_id, p.audience, p.sort
			 FROM kb_pages p LEFT JOIN teams t ON t.id = p.team_id
			 WHERE p.removed_at = '' AND (p.team_id IS NULL OR t.archived = 0)
			 ORDER BY p.sort, p.title`
		),
		all<{ section: string; page_id: number; sort: number }>(
			db,
			'SELECT section, page_id, sort FROM kb_website_fields ORDER BY sort, section'
		).catch(() =>
			all<{ section: string; page_id: number }>(db, 'SELECT section, page_id FROM kb_website_fields').then((rows) =>
				rows.map((r, i) => ({ ...r, sort: i * 10 }))
			)
		),
		loadKbConfig(db)
	]);

	const schemaByKey = new Map(SECTIONS.map((s) => [s.key, s]));
	const blocksByPage = new Map<number, KbBlockNode[]>();
	for (const link of links) {
		const base = schemaByKey.get(link.section);
		if (!base) continue;
		const eff = applySectionOverrides(base, config);
		const list = blocksByPage.get(link.page_id) ?? [];
		list.push({
			key: eff.key,
			title: eff.title,
			where: eff.where,
			fields: fieldNodesFromSchema(eff.fields)
		});
		blocksByPage.set(link.page_id, list);
	}

	const sectionsByName = new Map<string, KbSectionNode>();
	for (const name of config.sectionOrder) {
		sectionsByName.set(name, {
			name,
			...(config.sectionDescriptions.get(name) ? { description: config.sectionDescriptions.get(name) } : {}),
			pages: []
		});
	}

	for (const p of pages) {
		const secName = p.area || (p.team_id !== null ? 'Teams' : 'Other');
		let sec = sectionsByName.get(secName);
		if (!sec) {
			sec = {
				name: secName,
				...(config.sectionDescriptions.get(secName) ? { description: config.sectionDescriptions.get(secName) } : {}),
				pages: []
			};
			sectionsByName.set(secName, sec);
		}
		sec.pages.push({
			id: p.id,
			slug: p.slug,
			title: p.title,
			audience: p.audience,
			...(p.team_id !== null ? { teamId: p.team_id } : {}),
			blocks: blocksByPage.get(p.id) ?? []
		});
	}

	// Keep sections that have pages, or were explicitly configured in sectionOrder
	const sections = [...sectionsByName.values()].filter((s) => s.pages.length > 0 || config.sectionOrder.includes(s.name));
	return { terminology: config.terminology, sections };
}

async function computeStructureHash(input: {
	parentHash: string;
	editedBy: number | null;
	editedAt: string;
	note: string;
	body: string;
}) {
	const payload = ['kb-structure-v1', input.parentHash, String(input.editedBy ?? 0), input.editedAt, input.note, input.body].join('\n\0\n');
	return hex(await crypto.subtle.digest('SHA-256', enc.encode(payload)));
}

function sanitizeFieldOverrides(raw: unknown, schemaFields: Field[], path: string, errors: string[]): KbFieldNode[] {
	if (raw === undefined) return fieldNodesFromSchema(schemaFields);
	if (!Array.isArray(raw)) {
		errors.push(`${path}.fields must be an array.`);
		return fieldNodesFromSchema(schemaFields);
	}
	const inputByKey = new Map<string, Record<string, unknown>>();
	for (const item of raw) {
		if (!item || typeof item !== 'object') continue;
		const o = item as Record<string, unknown>;
		if (typeof o.k === 'string' && o.k.trim()) inputByKey.set(o.k.trim(), o);
	}
	return schemaFields.map((sf) => {
		const ov = inputByKey.get(sf.k);
		const label = ov && typeof ov.label === 'string' && ov.label.trim() ? ov.label.trim().slice(0, 120) : sf.label;
		const hintRaw = ov && typeof ov.hint === 'string' ? ov.hint.trim().slice(0, 300) : 'hint' in sf ? sf.hint : undefined;
		const node: KbFieldNode = { k: sf.k, label };
		if (hintRaw) node.hint = hintRaw;
		if ('fields' in sf && sf.fields) {
			node.fields = sanitizeFieldOverrides(ov?.fields, sf.fields, `${path}.${sf.k}`, errors);
		}
		return node;
	});
}

export type StructureApplyResult =
	| { ok: true; commitHash: string; summary: string; signed: boolean }
	| { ok: false; errors: string[]; stale?: boolean };

export const latestStructureCommit = (db: D1Database) =>
	first<{ id: number; commit_hash: string }>(db, 'SELECT id, commit_hash FROM kb_structure_revisions ORDER BY id DESC LIMIT 1').catch(() => null);

/** The exact text that gets hashed (and signed) for a structure change, and its note. */
export function structureCommitInput(rawJson: string, note: string): { canonical: string; note: string } | { error: string } {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawJson);
	} catch (e) {
		return { error: `Invalid JSON: ${e instanceof Error ? e.message : 'syntax error'}` };
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'Root value must be a JSON object with "terminology" and "sections".' };
	return { canonical: JSON.stringify(parsed, null, 2), note: note.trim().slice(0, 200) || 'Updated knowledge base structure' };
}

export const structureHash = computeStructureHash;

/** Validates and applies a KB structure document, recording a hash-chained commit (signed by the author's passkey when `proof` is given). */
export async function applyStructureJson(
	db: D1Database,
	secret: string,
	viewer: Pick<Viewer, 'id'>,
	rawJson: string,
	note: string,
	opts: { base?: number | null; proof?: CommitProof | null; origin?: string } = {}
): Promise<StructureApplyResult> {
	const input = structureCommitInput(rawJson, note);
	if ('error' in input) return { ok: false, errors: [input.error] };
	const parsed: unknown = JSON.parse(input.canonical);

	// Someone else changed the structure since this editor loaded: don't overwrite their work.
	const latestBefore = await latestStructureCommit(db);
	if (opts.base !== undefined && (latestBefore?.id ?? 0) !== (opts.base ?? 0)) {
		return { ok: false, stale: true, errors: ['Someone else changed the structure while you were editing. Reload to see their version, then make your change again.'] };
	}
	const parentHash = latestBefore?.commit_hash ?? '';
	const proof = opts.proof ?? null;
	if (proof && !freshSignedAt(proof.signedAt)) return { ok: false, errors: ['Your signature expired. Save again.'] };
	const editedAt = proof ? proof.signedAt : nowIso();
	const commitHash = await computeStructureHash({ parentHash, editedBy: viewer.id, editedAt, note: input.note, body: input.canonical });
	if (proof) {
		const check = await verifyCommitProof(db, viewer.id, commitHash, proof, opts.origin ?? '');
		if (!check.ok) return { ok: false, errors: ['Your passkey signature didn’t check out, so nothing was saved. Try again.'] };
	}

	const root = parsed as Record<string, unknown>;
	const errors: string[] = [];

	const tRaw = root.terminology && typeof root.terminology === 'object' ? (root.terminology as Record<string, unknown>) : {};
	const terminology: KbTerminology = {
		hubLabel: cleanLabel(tRaw.hubLabel, DEFAULT_TERMINOLOGY.hubLabel),
		sectionLabel: cleanLabel(tRaw.sectionLabel, DEFAULT_TERMINOLOGY.sectionLabel),
		pageLabel: cleanLabel(tRaw.pageLabel, DEFAULT_TERMINOLOGY.pageLabel),
		blockLabel: cleanLabel(tRaw.blockLabel, DEFAULT_TERMINOLOGY.blockLabel),
		fieldLabel: cleanLabel(tRaw.fieldLabel, DEFAULT_TERMINOLOGY.fieldLabel)
	};

	if (!Array.isArray(root.sections) || !root.sections.length) {
		return { ok: false, errors: ['"sections" must be a non-empty array.'] };
	}

	const [existingPages, existingLinks, existingTeams] = await Promise.all([
		all<KbPage & { removed_at: string }>(
			db,
			'SELECT id, slug, title, area, team_id, audience, sort, removed_at FROM kb_pages'
		),
		all<{ section: string; page_id: number }>(db, 'SELECT section, page_id FROM kb_website_fields'),
		all<{ id: number; name: string; kind: string; archived: number }>(db, 'SELECT id, name, kind, archived FROM teams')
	]);

	const pageById = new Map(existingPages.map((p) => [p.id, p]));
	const teamById = new Map(existingTeams.map((t) => [t.id, t]));
	const activeBySlug = new Map(existingPages.filter((p) => !p.removed_at).map((p) => [p.slug, p]));
	const schemaByKey = new Map(SECTIONS.map((s) => [s.key, s]));
	const requiredBlocks = new Set(existingLinks.map((l) => l.section));

	const seenSections = new Set<string>();
	const seenSlugs = new Set<string>();
	const seenPageIds = new Set<number>();
	const seenBlocks = new Set<string>();

	type PlannedPage = {
		existing: (KbPage & { removed_at: string }) | null;
		slug: string;
		title: string;
		area: string;
		audience: Audience;
		sort: number;
		removed: boolean;
		blocks: KbBlockNode[];
	};

	const normalizedSections: KbSectionNode[] = [];
	const plannedPages: PlannedPage[] = [];
	let sortCounter = 10;

	for (let si = 0; si < root.sections.length; si++) {
		const rawSec = root.sections[si];
		if (!rawSec || typeof rawSec !== 'object') {
			errors.push(`sections[${si}] must be an object.`);
			continue;
		}
		const secObj = rawSec as Record<string, unknown>;
		const secName = typeof secObj.name === 'string' ? secObj.name.trim().slice(0, 60) : '';
		if (!secName) {
			errors.push(`sections[${si}].name is required.`);
			continue;
		}
		const secKey = secName.toLowerCase();
		if (seenSections.has(secKey)) {
			errors.push(`Duplicate section name “${secName}”.`);
			continue;
		}
		seenSections.add(secKey);

		const description = typeof secObj.description === 'string' ? secObj.description.trim().slice(0, 300) : '';
		if (!Array.isArray(secObj.pages)) {
			errors.push(`sections[${si}].pages must be an array.`);
			continue;
		}

		const normPages: KbPageNode[] = [];

		for (let pi = 0; pi < secObj.pages.length; pi++) {
			const rawPage = secObj.pages[pi];
			const pPath = `sections[${si}].pages[${pi}]`;
			if (!rawPage || typeof rawPage !== 'object') {
				errors.push(`${pPath} must be an object.`);
				continue;
			}
			const pObj = rawPage as Record<string, unknown>;
			const title = typeof pObj.title === 'string' ? pObj.title.trim().slice(0, 120) : '';
			if (!title) {
				errors.push(`${pPath}.title is required.`);
				continue;
			}

			const rawId = typeof pObj.id === 'number' && Number.isInteger(pObj.id) ? pObj.id : undefined;
			const rawSlug = typeof pObj.slug === 'string' && pObj.slug.trim() ? slugify(pObj.slug.trim()) : slugify(title);
			if (!rawSlug || RESERVED_SLUGS.has(rawSlug)) {
				errors.push(`${pPath}.slug “${String(pObj.slug ?? '')}” is reserved or invalid.`);
				continue;
			}

			const existing = (rawId ? pageById.get(rawId) : undefined) ?? activeBySlug.get(rawSlug) ?? null;
			if (existing) {
				if (seenPageIds.has(existing.id)) {
					errors.push(`${pPath} references page id ${existing.id} more than once.`);
					continue;
				}
				seenPageIds.add(existing.id);
			}
			if (seenSlugs.has(rawSlug)) {
				errors.push(`Duplicate page slug “${rawSlug}”.`);
				continue;
			}
			seenSlugs.add(rawSlug);

			// Check slug collision against a removed page that isn't this page
			const slugOwner = existingPages.find((p) => p.slug === rawSlug);
			if (slugOwner && slugOwner.id !== existing?.id) {
				errors.push(`Slug “${rawSlug}” is already used by another page (id ${slugOwner.id}).`);
				continue;
			}

			const audience: Audience = pObj.audience === 'execs' ? 'execs' : 'members';
			const removed = pObj.removed === true;
			const rawBlocks = pObj.blocks === undefined ? [] : pObj.blocks;
			if (!Array.isArray(rawBlocks)) {
				errors.push(`${pPath}.blocks must be an array.`);
				continue;
			}

			const normBlocks: KbBlockNode[] = [];
			for (let bi = 0; bi < rawBlocks.length; bi++) {
				const rawBlk = rawBlocks[bi];
				const bPath = `${pPath}.blocks[${bi}]`;
				if (!rawBlk || typeof rawBlk !== 'object') {
					errors.push(`${bPath} must be an object.`);
					continue;
				}
				const bObj = rawBlk as Record<string, unknown>;
				const key = typeof bObj.key === 'string' ? bObj.key.trim() : '';
				const base = schemaByKey.get(key);
				if (!base) {
					errors.push(`${bPath}.key “${key}” is not a recognized block key.`);
					continue;
				}
				if (seenBlocks.has(key)) {
					errors.push(`Block “${key}” appears more than once.`);
					continue;
				}
				seenBlocks.add(key);
				if (audience === 'execs') {
					errors.push(`Page “${title}” is execs-only so it cannot hold public block “${key}”.`);
					continue;
				}
				if (removed) {
					errors.push(`Cannot remove page “${title}” while it still holds public block “${key}”. Move the block to another page first.`);
					continue;
				}
				const bTitle = typeof bObj.title === 'string' && bObj.title.trim() ? bObj.title.trim().slice(0, 120) : base.title;
				const bWhere = typeof bObj.where === 'string' ? bObj.where.trim().slice(0, 400) : base.where;
				const bFields = sanitizeFieldOverrides(bObj.fields, base.fields, bPath, errors);
				normBlocks.push({ key, title: bTitle, where: bWhere, fields: bFields });
			}

			if (removed && existing?.team_id) {
				errors.push(`Cannot remove team page “${title}”.`);
				continue;
			}

			const isTeamPage = existing?.team_id != null;
			const area = secName;

			plannedPages.push({
				existing,
				slug: rawSlug,
				title,
				area,
				audience,
				sort: sortCounter,
				removed,
				blocks: normBlocks
			});
			sortCounter += 10;

			if (!removed) {
				normPages.push({
					...(existing ? { id: existing.id } : {}),
					slug: rawSlug,
					title,
					audience,
					...(isTeamPage ? { teamId: existing!.team_id } : {}),
					blocks: normBlocks
				});
			}
		}

		normalizedSections.push({
			name: secName,
			...(description ? { description } : {}),
			pages: normPages
		});
	}

	for (const reqKey of requiredBlocks) {
		if (!seenBlocks.has(reqKey)) {
			errors.push(`Public website block “${reqKey}” is missing. Keep every website block assigned to a page so the public website stays intact.`);
		}
	}

	// Team pages are the source of truth for team names: check uniqueness across all teams (active and archived).
	const plannedTeamNameById = new Map<number, string>();
	for (const p of plannedPages) {
		if (p.existing?.team_id != null && !p.removed) {
			plannedTeamNameById.set(p.existing.team_id, p.title);
		}
	}
	const seenTeamNames = new Map<string, number>();
	for (const t of existingTeams) {
		if (!plannedTeamNameById.has(t.id)) {
			seenTeamNames.set(t.name.toLowerCase(), t.id);
		}
	}
	for (const p of plannedPages) {
		const teamId = p.existing?.team_id;
		if (teamId == null || p.removed) continue;
		const key = p.title.toLowerCase();
		const owner = seenTeamNames.get(key);
		if (owner !== undefined && owner !== teamId) {
			errors.push(`Team name “${p.title}” is already used by another team.`);
		} else {
			seenTeamNames.set(key, teamId);
		}
	}

	if (errors.length) return { ok: false, errors };

	// Apply page inserts / updates
	const finalPageIdBySlug = new Map<string, number>();
	let createdCount = 0;
	let updatedCount = 0;
	let removedCount = 0;

	// Temporarily avoid unique slug or team-name swap collisions by using a two-step update only if needed
	const statements: D1PreparedStatement[] = [];
	for (const p of plannedPages) {
		if (p.existing) {
			if (p.existing.slug !== p.slug) {
				statements.push(db.prepare('UPDATE kb_pages SET slug = ? WHERE id = ?').bind(`__tmp_${p.existing.id}_${crypto.randomUUID().slice(0, 8)}`, p.existing.id));
			}
			if (p.existing.team_id != null && !p.removed) {
				const curTeam = teamById.get(p.existing.team_id);
				if (curTeam && curTeam.name.toLowerCase() !== p.title.toLowerCase()) {
					statements.push(db.prepare('UPDATE teams SET name = ? WHERE id = ?').bind(`__tmp_team_${p.existing.team_id}_${crypto.randomUUID().slice(0, 8)}`, p.existing.team_id));
				}
			}
		}
	}
	if (statements.length) await db.batch(statements);

	const writeStmts: D1PreparedStatement[] = [];
	const toInsert: PlannedPage[] = [];

	for (const p of plannedPages) {
		if (p.existing) {
			if (p.removed) {
				writeStmts.push(db.prepare('UPDATE kb_pages SET removed_at = ? WHERE id = ?').bind(nowIso(), p.existing.id));
				removedCount++;
			} else {
				writeStmts.push(
					db
						.prepare('UPDATE kb_pages SET slug = ?, title = ?, area = ?, audience = ?, sort = ?, removed_at = ? WHERE id = ?')
						.bind(p.slug, p.title, p.area, p.audience, p.sort, '', p.existing.id)
				);
				if (p.existing.team_id != null) {
					const nextKind = p.audience === 'execs' ? 'exec' : 'project';
					writeStmts.push(
						db
							.prepare('UPDATE teams SET name = ?, kind = ? WHERE id = ? AND (name != ? OR kind != ?)')
							.bind(p.title, nextKind, p.existing.team_id, p.title, nextKind)
					);
				}
				finalPageIdBySlug.set(p.slug, p.existing.id);
				updatedCount++;
			}
		} else if (!p.removed) {
			toInsert.push(p);
		}
	}
	if (writeStmts.length) await db.batch(writeStmts);

	for (const p of toInsert) {
		const row = await first<{ id: number }>(
			db,
			'INSERT INTO kb_pages (slug, title, area, team_id, audience, sort, created_by) VALUES (?, ?, ?, NULL, ?, ?, ?) RETURNING id',
			p.slug,
			p.title,
			p.area,
			p.audience,
			p.sort,
			viewer.id
		);
		if (row) {
			finalPageIdBySlug.set(p.slug, row.id);
			createdCount++;
		}
	}

	// Update block assignments & ordering
	const blockStmts: D1PreparedStatement[] = [];
	for (const p of plannedPages) {
		if (p.removed) continue;
		const pageId = finalPageIdBySlug.get(p.slug);
		if (!pageId) continue;
		p.blocks.forEach((b, idx) => {
			blockStmts.push(
				db
					.prepare('INSERT INTO kb_website_fields (section, page_id, sort) VALUES (?, ?, ?) ON CONFLICT(section) DO UPDATE SET page_id = excluded.page_id, sort = excluded.sort')
					.bind(b.key, pageId, (idx + 1) * 10)
			);
		});
	}
	if (blockStmts.length) await db.batch(blockStmts);

	// Backfill newly created ids into normalizedSections (returned to callers; the commit keeps the signed text as submitted)
	for (const sec of normalizedSections) {
		for (const pg of sec.pages) {
			if (!pg.id) pg.id = finalPageIdBySlug.get(pg.slug);
		}
	}
	void terminology;

	const signature = await signCommit(secret, commitHash, viewer.id, editedAt);
	await db
		.prepare(
			`INSERT INTO kb_structure_revisions (body, edited_by, edited_at, note, commit_hash, parent_hash, signature, signer_key, signer_auth_data, signer_client_data, signer_signature)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(input.canonical, viewer.id, editedAt, input.note, commitHash, parentHash, signature, proof?.credentialId ?? '', proof?.authenticatorData ?? '', proof?.clientDataJSON ?? '', proof?.signature ?? '')
		.run();

	const parts = [`${updatedCount} updated`];
	if (createdCount) parts.push(`${createdCount} created`);
	if (removedCount) parts.push(`${removedCount} removed`);
	return { ok: true, commitHash, summary: parts.join(', '), signed: !!proof };
}

/** GitHub-style history of structure changes, each re-verified (chain, Hub HMAC, author's passkey). */
export async function structureCommitLog(db: D1Database, secret: string, limit = 25): Promise<CommitEntry[]> {
	type Row = SignerColumns & { id: number; body: string; edited_by: number | null; edited_at: string; note: string; commit_hash: string; parent_hash: string; signature: string; name: string | null };
	let rows: Row[];
	try {
		rows = await all<Row>(
			db,
			`SELECT r.id, r.body, r.edited_by, r.edited_at, r.note, r.commit_hash, r.parent_hash, r.signature,
				r.signer_key, r.signer_auth_data, r.signer_client_data, r.signer_signature, m.name
			 FROM kb_structure_revisions r LEFT JOIN members m ON m.id = r.edited_by
			 ORDER BY r.id DESC LIMIT ?`,
			limit + 1
		);
	} catch {
		return [];
	}
	const keys = await signerKeys(db, rows);
	const visible = rows.slice(0, limit);
	return Promise.all(
		visible.map(async (row, idx) => {
			const prev = rows[idx + 1] ?? null;
			const expectedHash = await computeStructureHash({ parentHash: row.parent_hash, editedBy: row.edited_by, editedAt: row.edited_at, note: row.note, body: row.body });
			const { status, signer } = await checkCommit(row, prev?.commit_hash ?? '', expectedHash, secret, keys);
			const { added, removed, lines } = diffLines(prev?.body ?? '', row.body);
			return {
				id: row.id,
				shortHash: row.commit_hash ? row.commit_hash.slice(0, 7) : `s${row.id}`,
				commitHash: row.commit_hash,
				parentHash: row.parent_hash,
				status,
				signer,
				edited_at: row.edited_at,
				edited_by: row.edited_by,
				name: row.name,
				note: row.note,
				added,
				removed,
				hunks: diffHunks(lines)
			};
		})
	);
}
