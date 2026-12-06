import { isExec } from '$lib/perm';
import { all } from '$lib/server/db';
import type { Env, Viewer } from '$lib/types';

/** Google's open-source EmbeddingGemma 300M model on Cloudflare Workers AI (768-dim cosine embeddings). */
export const EMBEDDING_MODEL = '@cf/google/embeddinggemma-300m';

export type EmbedKind = 'kb' | 'decision' | 'person' | 'team' | 'subteam' | 'task' | 'board' | 'meeting' | 'update' | 'email' | 'contact' | 'file';

type SourceDoc = {
	kind: EmbedKind;
	item_id: string;
	title: string;
	subtitle: string;
	href: string;
	team_id: number | null;
	visibility: 'all' | 'exec' | 'team';
	text: string;
};

type StoredEmbedding = {
	kind: EmbedKind;
	item_id: string;
	title: string;
	subtitle: string;
	href: string;
	team_id: number | null;
	visibility: string;
	embedding: string;
};

/** Fast deterministic FNV-1a hash so we only re-embed items whose text actually changed. */
function hashText(s: string): string {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return (h >>> 0).toString(16);
}

/** Run Google EmbeddingGemma via Cloudflare Workers AI. */
export async function embedTexts(ai: NonNullable<Env['AI']>, texts: string[]): Promise<number[][]> {
	if (!texts.length) return [];
	const trimmed = texts.map((t) => t.replace(/\s+/g, ' ').trim().slice(0, 1400) || ' ');
	const out = (await ai.run(EMBEDDING_MODEL, { text: trimmed })) as { data?: number[][] };
	if (!Array.isArray(out?.data)) return [];
	return out.data;
}

export function cosineSimilarity(a: number[], b: number[]): number {
	const len = Math.min(a.length, b.length);
	if (!len) return 0;
	let dot = 0;
	let na = 0;
	let nb = 0;
	for (let i = 0; i < len; i++) {
		const x = a[i];
		const y = b[i];
		dot += x * y;
		na += x * x;
		nb += y * y;
	}
	const denom = Math.sqrt(na) * Math.sqrt(nb);
	return denom > 0 ? dot / denom : 0;
}

async function collectHubDocs(db: D1Database): Promise<SourceDoc[]> {
	const [kbPages, people, teams, subteams, tasks, boardTasks, meetings, updates, emails, contacts, files, decisions] = await Promise.all([
		all<{ id: number; slug: string; title: string; area: string; audience: string; team_id: number | null; body: string | null }>(
			db,
			`SELECT p.id, p.slug, p.title, p.area, p.audience, p.team_id,
			        (SELECT v.body FROM kb_versions v WHERE v.page_id = p.id ORDER BY v.id DESC LIMIT 1) AS body
			 FROM kb_pages p LEFT JOIN teams t ON t.id = p.team_id
			 WHERE p.removed_at = '' AND (p.team_id IS NULL OR t.archived = 0)`
		).catch(() => []),
		all<{ id: number; name: string; email: string; role: string; title: string; major: string | null; teams: string | null }>(
			db,
			`SELECT m.id, m.name, m.email, m.role, m.title, m.major,
			        (SELECT group_concat(t.name, ', ') FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.member_id = m.id AND t.archived = 0) AS teams
			 FROM members m WHERE m.status = 'active'`
		).catch(() => []),
		all<{ id: number; name: string; kind: string; description: string | null }>(
			db,
			`SELECT id, name, kind, description FROM teams WHERE archived = 0`
		).catch(() => []),
		all<{ id: number; team_id: number; team_name: string; name: string; description: string }>(
			db,
			`SELECT s.id, s.team_id, t.name AS team_name, s.name, s.description
			 FROM subteams s JOIN teams t ON t.id = s.team_id
			 WHERE s.archived = 0 AND t.archived = 0`
		).catch(() => []),
		all<{ id: number; title: string; details: string; assignee: string; due_date: string; team_id: number | null; status: string }>(
			db,
			`SELECT t.id, t.title, t.details, a.name AS assignee, t.due_date, t.team_id, t.status
			 FROM tasks t JOIN members a ON a.id = t.assignee_id
			 LEFT JOIN teams tm ON tm.id = t.team_id
			 WHERE t.status != 'dropped' AND (t.team_id IS NULL OR tm.archived = 0)
			 ORDER BY CASE WHEN t.status = 'open' THEN 0 ELSE 1 END, t.id DESC LIMIT 200`
		).catch(() => []),
		all<{ id: string; title: string; details: string; team_id: number; team_name: string; due_date: string }>(
			db,
			`SELECT b.id, b.title, b.details, b.team_id, tm.name AS team_name, b.due_date
			 FROM board_tasks b JOIN teams tm ON tm.id = b.team_id
			 WHERE b.id IS NOT NULL AND b.id != '' AND b.status != 'dropped' AND tm.archived = 0
			 ORDER BY CASE WHEN b.status != 'done' THEN 0 ELSE 1 END, b.created_at DESC LIMIT 160`
		).catch(() => []),
		all<{ id: number; title: string; date: string; agenda: string; notes: string; team_id: number; kind: string }>(
			db,
			`SELECT m.id, m.title, m.date, m.agenda, m.notes, m.team_id, m.kind
			 FROM meetings m LEFT JOIN teams t ON t.id = m.team_id
			 WHERE m.team_id IS NULL OR t.archived = 0
			 ORDER BY m.date DESC, m.id DESC LIMIT 60`
		).catch(() => []),
		all<{ meeting_id: number; member_id: number; member_name: string; meeting_title: string; meeting_date: string; team_id: number; body: string }>(
			db,
			`SELECT u.meeting_id, u.member_id, mb.name AS member_name, m.title AS meeting_title, m.date AS meeting_date, m.team_id, u.body
			 FROM meeting_updates u
			 JOIN members mb ON mb.id = u.member_id
			 JOIN meetings m ON m.id = u.meeting_id
			 LEFT JOIN teams t ON t.id = m.team_id
			 WHERE m.team_id IS NULL OR t.archived = 0
			 ORDER BY u.updated_at DESC LIMIT 80`
		).catch(() => []),
		all<{ id: number; subject: string; last_at: string; sender: string; snippet: string }>(
			db,
			`SELECT t.id, t.subject, t.last_at,
			        COALESCE((SELECT COALESCE(NULLIF(m.from_name, ''), m.from_email) FROM inbox_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1), '') AS sender,
			        COALESCE((SELECT substr(m.text, 1, 900) FROM inbox_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1), '') AS snippet
			 FROM inbox_threads t
			 ORDER BY t.last_at DESC, t.id DESC LIMIT 100`
		).catch(() => []),
		all<{ id: number; name: string; organization: string; kind: string; status: string; amount: string; outcome: string; notes: string }>(
			db,
			`SELECT id, name, organization, kind, status, amount, outcome, notes FROM outreach ORDER BY updated_at DESC LIMIT 120`
		).catch(() => []),
		all<{ key: string; name: string; team_id: number | null; folder: string; team_name: string | null }>(
			db,
			`SELECT f.key, f.name, f.team_id, f.folder, t.name AS team_name
			 FROM club_files f LEFT JOIN teams t ON t.id = f.team_id
			 WHERE f.removed_at = '' AND (f.team_id IS NULL OR t.archived = 0) ORDER BY f.updated_at DESC LIMIT 120`
		).catch(() => []),
		all<{ id: number; title: string; rule: string; rationale: string; scope: string; status: string; team_id: number | null; team_name: string | null; owner_name: string | null }>(
			db,
			`SELECT d.id, d.title, d.rule, d.rationale, d.scope, d.status, d.team_id, t.name AS team_name, ow.name AS owner_name
			 FROM club_decisions d
			 LEFT JOIN teams t ON t.id = d.team_id
			 LEFT JOIN members ow ON ow.id = d.owner_id
			 WHERE d.status IN ('active', 'proposed')
			 ORDER BY d.updated_at DESC LIMIT 120`
		).catch(() => [])
	]);

	const docs: SourceDoc[] = [];

	for (const d of decisions) {
		const scopeName = d.scope === 'club' ? 'Club-wide' : d.scope === 'all_leads' ? 'All Leads' : d.scope === 'exec' ? 'Exec Board' : d.team_name || 'Team';
		docs.push({
			kind: 'decision',
			item_id: String(d.id),
			title: d.title,
			subtitle: `${d.status === 'active' ? 'Active decision' : 'Proposed decision'} · ${scopeName}`,
			href: `/decisions/${d.id}`,
			team_id: d.team_id,
			visibility: d.scope === 'exec' ? 'exec' : d.scope === 'team' ? 'team' : 'all',
			text: `Decision (${d.status}, ${scopeName}): ${d.title}. Rule: ${d.rule}. Rationale: ${d.rationale}. Owner: ${d.owner_name ?? ''}`
		});
	}
	for (const k of kbPages) {
		const isTeamDoc = k.team_id != null;
		const title = isTeamDoc && !/(document|doc|page)$/i.test(k.title.trim()) ? `${k.title} Team Document` : k.title;
		docs.push({
			kind: 'kb',
			item_id: k.slug,
			title,
			subtitle: isTeamDoc ? 'Team document · Knowledge base' : `Knowledge base${k.area ? ` · ${k.area}` : ''}`,
			href: `/handbook/${k.slug}`,
			team_id: k.team_id,
			visibility: k.audience === 'execs' ? 'exec' : 'all',
			text: `${isTeamDoc ? 'Team document' : 'Knowledge Base page'}: ${title}. Area: ${k.area}. ${k.body ?? ''}`
		});
	}
	for (const p of people) {
		docs.push({
			kind: 'person',
			item_id: String(p.id),
			title: p.name,
			subtitle: [p.title || (p.role === 'exec' ? 'Exec' : ''), p.teams].filter(Boolean).join(' · ') || p.email,
			href: `/people/${p.id}`,
			team_id: null,
			visibility: 'all',
			text: `Person: ${p.name}. Role: ${p.role} ${p.title}. Major: ${p.major ?? ''}. Teams: ${p.teams ?? ''}. Email: ${p.email}`
		});
	}
	for (const t of teams) {
		docs.push({
			kind: 'team',
			item_id: String(t.id),
			title: t.name,
			subtitle: t.kind === 'exec' ? 'Exec team' : 'Team',
			href: `/teams/${t.id}`,
			team_id: t.id,
			visibility: t.kind === 'exec' ? 'exec' : 'all',
			text: `Team: ${t.name} (${t.kind}). ${t.description ?? ''}`
		});
	}
	for (const s of subteams) {
		docs.push({
			kind: 'subteam',
			item_id: String(s.id),
			title: `${s.team_name} · ${s.name}`,
			subtitle: `Subteam of ${s.team_name}`,
			href: `/teams/${s.team_id}/subteams/${s.id}`,
			team_id: s.team_id,
			visibility: 'all',
			text: `Subteam: ${s.name} under ${s.team_name}. ${s.description}`
		});
	}
	for (const t of tasks) {
		const statusNote = t.status === 'done' ? ' · Done' : '';
		docs.push({
			kind: 'task',
			item_id: String(t.id),
			title: t.title,
			subtitle: `${t.assignee} · due ${t.due_date}${statusNote}`,
			href: `/tasks/${t.id}`,
			team_id: t.team_id,
			visibility: 'team',
			text: `Task: ${t.title}. Assignee: ${t.assignee}. Due: ${t.due_date}. ${t.details}`
		});
	}
	for (const b of boardTasks) {
		docs.push({
			kind: 'board',
			item_id: b.id,
			title: b.title,
			subtitle: `${b.team_name} · due ${b.due_date}`,
			href: `/board-tasks/${b.id}`,
			team_id: b.team_id,
			visibility: 'team',
			text: `Unassigned team task: ${b.title}. Team: ${b.team_name}. Due: ${b.due_date}. ${b.details}`
		});
	}
	for (const m of meetings) {
		docs.push({
			kind: 'meeting',
			item_id: String(m.id),
			title: m.title,
			subtitle: m.date,
			href: `/meetings/${m.id}`,
			team_id: m.team_id,
			visibility: m.kind === 'event' ? 'all' : 'team',
			text: `Meeting: ${m.title} on ${m.date}. ${m.agenda} ${m.notes}`
		});
	}
	for (const u of updates) {
		docs.push({
			kind: 'update',
			item_id: `${u.meeting_id}:${u.member_id}`,
			title: `${u.member_name} — ${u.meeting_title}`,
			subtitle: `Written update · ${u.meeting_date}`,
			href: `/meetings/${u.meeting_id}#updates`,
			team_id: u.team_id,
			visibility: 'team',
			text: `Written update by ${u.member_name} for ${u.meeting_title} (${u.meeting_date}): ${u.body}`
		});
	}
	for (const e of emails) {
		const date = e.last_at ? e.last_at.slice(0, 10) : '';
		docs.push({
			kind: 'email',
			item_id: String(e.id),
			title: e.subject || '(no subject)',
			subtitle: [e.sender, date].filter(Boolean).join(' · '),
			href: `/email/${e.id}`,
			team_id: null,
			visibility: 'exec',
			text: `Email thread: ${e.subject}. From: ${e.sender}. Date: ${date}. ${e.snippet}`
		});
	}
	for (const c of contacts) {
		docs.push({
			kind: 'contact',
			item_id: String(c.id),
			title: c.organization && c.name ? `${c.organization} (${c.name})` : c.organization || c.name,
			subtitle: [c.kind, c.status, c.amount].filter(Boolean).join(' · '),
			href: `/outreach/${c.id}`,
			team_id: null,
			visibility: 'exec',
			text: `Contact / Grant: ${c.name} at ${c.organization}. Kind: ${c.kind}. Status: ${c.status}. Amount: ${c.amount}. Outcome: ${c.outcome}. ${c.notes}`
		});
	}
	for (const f of files) {
		docs.push({
			kind: 'file',
			item_id: f.key,
			title: f.name,
			subtitle: [f.team_name || 'Club file', f.folder].filter(Boolean).join(' · '),
			href: `/files/${encodeURIComponent(f.key)}`,
			team_id: f.team_id,
			visibility: f.team_id == null ? 'all' : 'team',
			text: `File: ${f.name}. Team: ${f.team_name ?? 'Club'}. Folder: ${f.folder}`
		});
	}

	return docs;
}

/** Incrementally embeds new/changed Hub objects using Google's open-source EmbeddingGemma model. */
export async function syncHubEmbeddings(env: Env, maxPerRun = 80): Promise<{ embedded: number; total: number }> {
	if (!env.AI) return { embedded: 0, total: 0 };
	const docs = await collectHubDocs(env.DB);
	const existingRows = await all<{ kind: string; item_id: string; text_hash: string }>(
		env.DB,
		'SELECT kind, item_id, text_hash FROM hub_embeddings'
	).catch(() => []);
	const existing = new Map(existingRows.map((r) => [`${r.kind}:${r.item_id}`, r.text_hash]));

	const toEmbed: (SourceDoc & { hash: string })[] = [];
	const currentKeys = new Set<string>();
	for (const d of docs) {
		const key = `${d.kind}:${d.item_id}`;
		currentKeys.add(key);
		const hash = hashText(`${d.title}\n${d.subtitle}\n${d.text}`);
		if (existing.get(key) !== hash) {
			toEmbed.push({ ...d, hash });
		}
	}

	const batchSlice = toEmbed.slice(0, maxPerRun);
	let embedded = 0;
	const CHUNK = 20;
	for (let i = 0; i < batchSlice.length; i += CHUNK) {
		const chunk = batchSlice.slice(i, i + CHUNK);
		const vectors = await embedTexts(
			env.AI,
			chunk.map((c) => c.text)
		);
		if (vectors.length !== chunk.length) continue;
		const stmts = chunk.map((c, j) =>
			env.DB.prepare(
				`INSERT INTO hub_embeddings (kind, item_id, title, subtitle, href, team_id, visibility, text_hash, embedding, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
				 ON CONFLICT (kind, item_id) DO UPDATE SET
				   title = excluded.title,
				   subtitle = excluded.subtitle,
				   href = excluded.href,
				   team_id = excluded.team_id,
				   visibility = excluded.visibility,
				   text_hash = excluded.text_hash,
				   embedding = excluded.embedding,
				   updated_at = excluded.updated_at`
			).bind(c.kind, c.item_id, c.title, c.subtitle, c.href, c.team_id, c.visibility, c.hash, JSON.stringify(vectors[j]))
		);
		await env.DB.batch(stmts);
		embedded += chunk.length;
	}

	// Clean up stale entries that no longer exist.
	const stale = existingRows.filter((r) => !currentKeys.has(`${r.kind}:${r.item_id}`)).slice(0, 50);
	if (stale.length) {
		await env.DB.batch(
			stale.map((r) => env.DB.prepare('DELETE FROM hub_embeddings WHERE kind = ? AND item_id = ?').bind(r.kind, r.item_id))
		);
	}

	return { embedded, total: docs.length };
}

export async function syncHubEmbeddingsQuietly(env: Env): Promise<void> {
	try {
		await syncHubEmbeddings(env, 60);
	} catch (e) {
		console.error('[embeddings] sync failed', e);
	}
}

export type SemanticHit = {
	kind: EmbedKind;
	id: string;
	title: string;
	subtitle: string;
	href: string;
	score: number;
};

/** Semantic search over hub_embeddings using Google's EmbeddingGemma 300M model. */
export async function semanticSearchHub(
	env: Env,
	v: Viewer,
	query: string,
	kind: EmbedKind | 'all' = 'all',
	limit = 8
): Promise<SemanticHit[]> {
	if (!env.AI || query.trim().length < 2) return [];
	const [qVec] = await embedTexts(env.AI, [query]);
	if (!qVec?.length) return [];

	const rows = await all<StoredEmbedding>(
		env.DB,
		kind === 'all'
			? 'SELECT kind, item_id, title, subtitle, href, team_id, visibility, embedding FROM hub_embeddings'
			: 'SELECT kind, item_id, title, subtitle, href, team_id, visibility, embedding FROM hub_embeddings WHERE kind = ?',
		...(kind === 'all' ? [] : [kind])
	).catch(() => []);

	const exec = isExec(v);
	const scored: SemanticHit[] = [];
	for (const r of rows) {
		if (!exec) {
			if (r.visibility === 'exec') continue;
			if (r.visibility === 'team' && r.team_id != null && !v.teamIds.has(r.team_id)) continue;
		}
		let vec: number[];
		try {
			vec = JSON.parse(r.embedding) as number[];
		} catch {
			continue;
		}
		const score = cosineSimilarity(qVec, vec);
		if (score >= 0.32) {
			scored.push({
				kind: r.kind,
				id: r.item_id,
				title: r.title,
				subtitle: r.subtitle,
				href: r.href,
				score
			});
		}
	}
	scored.sort((a, b) => b.score - a.score);
	return scored.slice(0, limit);
}
