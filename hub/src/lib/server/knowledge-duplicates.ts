import { all } from './db.ts';
type Row = { slug: string; title: string; team_id: number | null; removed_at: string; section: string | null; body: string };

/** Compare newly authored prose and external destinations. Labels, internal navigation,
 * dated revision history and reference tokens do not define a second fact. */
export function factText(value: unknown) {
	const facts = new Map<string, number>();
	const add = (fact: string) => facts.set(fact, (facts.get(fact) ?? 0) + 1);
	function visit(v: unknown) {
		if (v && typeof v === 'object') {
			Object.values(v).forEach(visit);
			return;
		}
		if (typeof v !== 'string') return;
		const clean = v
			.replace(/\{\{[^}]+\}\}/g, ' ')
			.replace(/https?:\/\/[^\s)\]"<>]+/gi, (url) => {
				add(url.replace(/[.,;!]+$/, '').replace(/\/$/, ''));
				return ' ';
			})
			.replace(/\[[^\]]*\]\(\/[^)]*\)/g, ' ');
		for (const sentence of clean.split(/(?<=[.!?])\s+|\n/g)) {
			const text = sentence.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
			if (text.length >= 45 && text.split(' ').length >= 7) add(text);
		}
	}
	visit(value);
	return facts;
}

export async function repeatedSource(
	db: D1Database,
	slug: string,
	section: string | null,
	previous: unknown,
	proposed: unknown,
	seeExec: boolean,
	opts?: { ignoreTeamId?: number | null }
) {
	const before = factText(previous);
	const added = new Set<string>();
	for (const [fact, count] of factText(proposed)) {
		if (count <= (before.get(fact) ?? 0)) continue;
		if (count > 1) return { title: 'this topic', href: '/handbook/' + slug + (section ? '#' + section : ''), fact };
		added.add(fact);
	}
	if (!added.size) return null;
	const ignoreTeamId = opts?.ignoreTeamId ?? null;
	const rows = await all<Row>(
		db,
		`SELECT p.slug,p.title,p.team_id,p.removed_at,r.public_key AS section,r.body
		FROM kb_revisions r
		JOIN kb_pages p ON p.id=r.page_id
		LEFT JOIN teams t ON p.team_id=t.id
		WHERE r.social_post_id IS NULL AND (
			(
				r.public_key IS NULL
				AND p.removed_at=''
				AND (p.audience='members' OR ?1)
				AND (t.id IS NULL OR (t.archived=0 AND (t.kind!='exec' OR ?1)))
				AND r.id=(SELECT max(v.id) FROM kb_revisions v WHERE v.page_id=p.id AND v.social_post_id IS NULL AND v.public_key IS NULL)
			)
			OR (
				r.public_key IS NOT NULL
				AND (r.public_key = 'teams' OR EXISTS (SELECT 1 FROM kb_website_fields f WHERE f.section = r.public_key))
				AND r.id=(SELECT max(v.id) FROM kb_revisions v WHERE v.public_key=r.public_key)
			)
		)`,
		seeExec ? 1 : 0
	);
	for (const row of rows) {
		if (section && row.section === section) continue;
		if (!section && row.slug === slug && row.section === null) continue;
		if (ignoreTeamId != null && row.section === null && row.team_id === ignoreTeamId) continue;
		let parsed: unknown = row.section ? JSON.parse(row.body) : row.body;
		if (ignoreTeamId != null && row.section === 'teams' && parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).items)) {
			const obj = parsed as Record<string, unknown>;
			parsed = {
				...obj,
				items: (obj.items as Record<string, unknown>[]).filter((item) => Number(item?.team) !== ignoreTeamId)
			};
		}
		for (const fact of factText(parsed).keys()) {
			if (added.has(fact)) {
				if (row.section === 'teams') return { title: 'the Teams website page', href: '/teams', fact };
				return { title: row.title, href: '/handbook/' + row.slug + (row.section ? '#' + row.section : ''), fact };
			}
		}
	}
	return null;
}
