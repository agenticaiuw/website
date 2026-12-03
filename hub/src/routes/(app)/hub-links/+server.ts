import { error, json } from '@sveltejs/kit';
import { todayIn } from '$lib/dates';
import { isExec } from '$lib/perm';
import { all } from '$lib/server/db';
import { semanticSearchHub, syncHubEmbeddings, type EmbedKind } from '$lib/server/embeddings';
import { pagesFor as kbPagesFor } from '$lib/server/knowledge';
import type { RequestHandler } from './$types';

export type HubLinkItem = {
	kind: 'person' | 'team' | 'kb' | 'task' | 'board' | 'meeting' | 'update' | 'email';
	id: string;
	title: string;
	subtitle: string;
	href: string;
	semantic?: boolean;
};

/** Fast authenticated keyword + Google EmbeddingGemma semantic search across Hub objects. */
export const GET: RequestHandler = async ({ url, locals: { env, viewer: v } }) => {
	const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
	const kind = (url.searchParams.get('kind') ?? 'all').trim();
	const like = `%${q}%`;
	const db = env.DB;
	const exec = isExec(v);
	const teamIds = [...v.teamIds];
	const items: HubLinkItem[] = [];

	const want = (k: HubLinkItem['kind']) => kind === 'all' || kind === k;

	const [people, teams, kbPages, tasks, boardTasks, meetings, emails, semanticHits] = await Promise.all([
		want('person')
			? all<{ id: number; name: string; email: string }>(
					db,
					q
						? `SELECT id, name, email FROM members WHERE status = 'active' AND (lower(name) LIKE ? OR lower(email) LIKE ?) ORDER BY name LIMIT 8`
						: `SELECT id, name, email FROM members WHERE status = 'active' ORDER BY name LIMIT 8`,
					...(q ? [like, like] : [])
				).catch(() => [])
			: Promise.resolve([]),
		want('team')
			? all<{ id: number; name: string; kind: string }>(
					db,
					q
						? `SELECT id, name, kind FROM teams WHERE archived = 0 AND lower(name) LIKE ? ORDER BY name LIMIT 8`
						: `SELECT id, name, kind FROM teams WHERE archived = 0 ORDER BY name LIMIT 8`,
					...(q ? [like] : [])
				).catch(() => [])
			: Promise.resolve([]),
		want('kb')
			? kbPagesFor(db, v)
					.then((pages) =>
						pages
							.filter((p) => !q || p.title.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q))
							.slice(0, 8)
					)
					.catch(() => [])
			: Promise.resolve([]),
		want('task')
			? all<{ id: number; title: string; assignee: string; due_date: string }>(
					db,
					q
						? `SELECT t.id, t.title, a.name AS assignee, t.due_date
						   FROM tasks t JOIN members a ON a.id = t.assignee_id
						   WHERE t.status != 'done' AND (lower(t.title) LIKE ? OR lower(a.name) LIKE ?)
						   ${exec ? '' : 'AND (t.assignee_id = ? OR t.team_id IN (SELECT value FROM json_each(?)))'}
						   ORDER BY t.due_date, t.id DESC LIMIT 8`
						: `SELECT t.id, t.title, a.name AS assignee, t.due_date
						   FROM tasks t JOIN members a ON a.id = t.assignee_id
						   WHERE t.status != 'done'
						   ${exec ? '' : 'AND (t.assignee_id = ? OR t.team_id IN (SELECT value FROM json_each(?)))'}
						   ORDER BY t.due_date, t.id DESC LIMIT 8`,
					...(q ? [like, like] : []),
					...(exec ? [] : [v.id, JSON.stringify(teamIds)])
				).catch(() => [])
			: Promise.resolve([]),
		want('board')
			? all<{ id: string; title: string; team_name: string; due_date: string }>(
					db,
					q
						? `SELECT b.id, b.title, tm.name AS team_name, b.due_date
						   FROM board_tasks b JOIN teams tm ON tm.id = b.team_id
						   WHERE b.status != 'done' AND lower(b.title) LIKE ?
						   ${exec ? '' : 'AND b.team_id IN (SELECT value FROM json_each(?))'}
						   ORDER BY b.due_date, b.created_at DESC LIMIT 8`
						: `SELECT b.id, b.title, tm.name AS team_name, b.due_date
						   FROM board_tasks b JOIN teams tm ON tm.id = b.team_id
						   WHERE b.status != 'done'
						   ${exec ? '' : 'AND b.team_id IN (SELECT value FROM json_each(?))'}
						   ORDER BY b.due_date, b.created_at DESC LIMIT 8`,
					...(q ? [like] : []),
					...(exec ? [] : [JSON.stringify(teamIds)])
				).catch(() => [])
			: Promise.resolve([]),
		want('meeting')
			? all<{ id: number; title: string; date: string }>(
					db,
					q
						? `SELECT id, title, date FROM meetings
						   WHERE lower(title) LIKE ?
						   ${exec ? '' : "AND (team_id IN (SELECT value FROM json_each(?)) OR kind = 'event')"}
						   ORDER BY CASE WHEN date >= ? THEN 0 ELSE 1 END,
						            CASE WHEN date >= ? THEN date END ASC,
						            date DESC, id DESC
						   LIMIT 30`
						: `SELECT id, title, date FROM meetings
						   ${exec ? '' : "WHERE (team_id IN (SELECT value FROM json_each(?)) OR kind = 'event')"}
						   ORDER BY CASE WHEN date >= ? THEN 0 ELSE 1 END,
						            CASE WHEN date >= ? THEN date END ASC,
						            date DESC, id DESC
						   LIMIT 30`,
					...(q ? [like] : []),
					...(exec ? [] : [JSON.stringify(teamIds)]),
					todayIn(env.TIMEZONE),
					todayIn(env.TIMEZONE)
				).catch(() => [])
			: Promise.resolve([]),
		want('email') && exec
			? all<{ id: number; subject: string; last_at: string; sender: string }>(
					db,
					q
						? `SELECT t.id, t.subject, t.last_at,
						          COALESCE((SELECT COALESCE(NULLIF(m.from_name, ''), m.from_email) FROM inbox_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1), '') AS sender
						   FROM inbox_threads t
						   WHERE lower(t.subject) LIKE ?1
						      OR EXISTS (
						          SELECT 1 FROM inbox_messages m
						          WHERE m.thread_id = t.id
						            AND (lower(m.from_name) LIKE ?1 OR lower(m.from_email) LIKE ?1 OR lower(m.to_email) LIKE ?1 OR lower(m.text) LIKE ?1)
						      )
						   ORDER BY t.last_at DESC, t.id DESC LIMIT 12`
						: `SELECT t.id, t.subject, t.last_at,
						          COALESCE((SELECT COALESCE(NULLIF(m.from_name, ''), m.from_email) FROM inbox_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1), '') AS sender
						   FROM inbox_threads t
						   ORDER BY t.last_at DESC, t.id DESC LIMIT 12`,
					...(q ? [like] : [])
				).catch(() => [])
			: Promise.resolve([]),
		q.length >= 2 && env.AI
			? semanticSearchHub(env, v, q, (kind as EmbedKind | 'all') || 'all', 8).catch(() => [])
			: Promise.resolve([])
	]);

	const seen = new Set<string>();
	const push = (item: HubLinkItem) => {
		const key = `${item.kind}:${item.id}`;
		if (seen.has(key)) return;
		seen.add(key);
		items.push(item);
	};

	for (const p of people) push({ kind: 'person', id: String(p.id), title: p.name, subtitle: p.email, href: `/people/${p.id}` });
	for (const t of teams) push({ kind: 'team', id: String(t.id), title: t.name, subtitle: t.kind === 'exec' ? 'Exec team' : 'Team', href: `/teams/${t.id}` });
	for (const k of kbPages) push({ kind: 'kb', id: k.slug, title: k.title, subtitle: 'Knowledge base', href: `/handbook/${k.slug}` });
	for (const t of tasks) push({ kind: 'task', id: String(t.id), title: t.title, subtitle: `${t.assignee} · due ${t.due_date}`, href: `/tasks/${t.id}` });
	for (const b of boardTasks) push({ kind: 'board', id: b.id, title: b.title, subtitle: `${b.team_name} · due ${b.due_date}`, href: `/board-tasks/${b.id}` });
	for (const m of meetings) push({ kind: 'meeting', id: String(m.id), title: m.title, subtitle: m.date, href: `/meetings/${m.id}` });
	for (const e of emails) {
		const date = e.last_at ? e.last_at.slice(0, 10) : '';
		push({ kind: 'email', id: String(e.id), title: e.subject || '(no subject)', subtitle: [e.sender, date].filter(Boolean).join(' · '), href: `/email/${e.id}` });
	}
	for (const s of semanticHits) {
		push({ kind: s.kind, id: s.id, title: s.title, subtitle: s.subtitle, href: s.href, semantic: true });
	}

	return json({ items });
};

/** Exec-only trigger to backfill / refresh Google EmbeddingGemma vectors on demand. */
export const POST: RequestHandler = async ({ locals: { env, viewer: v } }) => {
	if (!isExec(v)) error(403, 'Forbidden');
	const result = await syncHubEmbeddings(env, 120);
	return json({ ok: true, ...result });
};
