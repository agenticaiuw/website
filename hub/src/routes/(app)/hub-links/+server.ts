import { error, json } from '@sveltejs/kit';
import { todayIn } from '$lib/dates';
import { isExec } from '$lib/perm';
import { all } from '$lib/server/db';
import { earliestThreadDate } from '$lib/server/email-date';
import { semanticSearchHub, syncHubEmbeddings, type EmbedKind } from '$lib/server/embeddings';
import { pagesFor as kbPagesFor } from '$lib/server/knowledge';
import { SECTIONS } from '$lib/server/site/schema';
import type { RequestHandler } from './$types';

export type HubLinkItem = {
	kind: 'person' | 'team' | 'subteam' | 'kb' | 'task' | 'board' | 'meeting' | 'update' | 'email' | 'contact' | 'file';
	id: string;
	title: string;
	subtitle: string;
	href: string;
	semantic?: boolean;
};

/** Fast authenticated keyword search across all Hub objects; runs EmbeddingGemma semantic search when ?semantic=1. */
export const GET: RequestHandler = async ({ url, locals: { env, viewer: v } }) => {
	const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
	const kind = (url.searchParams.get('kind') ?? 'all').trim();
	const useSemantic = url.searchParams.get('semantic') === '1';
	const like = `%${q}%`;
	const db = env.DB;
	const exec = isExec(v);
	const teamIds = [...v.teamIds];
	const items: HubLinkItem[] = [];

	const want = (k: HubLinkItem['kind']) => kind === 'all' || kind === k;

	const [people, teams, subteams, kbPages, siteVarRows, tasks, boardTasks, meetings, emails, contacts, files, semanticHits] = await Promise.all([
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
		want('subteam')
			? all<{ id: number; team_id: number; team_name: string; name: string }>(
					db,
					q
						? `SELECT s.id, s.team_id, t.name AS team_name, s.name
						   FROM subteams s JOIN teams t ON t.id = s.team_id
						   WHERE s.archived = 0 AND t.archived = 0 AND (lower(s.name) LIKE ? OR lower(t.name) LIKE ?)
						   ORDER BY t.name, s.name LIMIT 8`
						: `SELECT s.id, s.team_id, t.name AS team_name, s.name
						   FROM subteams s JOIN teams t ON t.id = s.team_id
						   WHERE s.archived = 0 AND t.archived = 0
						   ORDER BY t.name, s.name LIMIT 8`,
					...(q ? [like, like] : [])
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
		want('kb') && q
			? all<{ section: string; slug: string; title: string }>(
					db,
					`SELECT f.section, p.slug, p.title FROM kb_website_fields f JOIN kb_pages p ON p.id = f.page_id WHERE p.removed_at = ''`
				).catch(() => [])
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
						   WHERE t.merged_into IS NULL
						     AND (
						       lower(t.subject) LIKE ?1
						       OR EXISTS (
						          SELECT 1 FROM inbox_messages m
						          WHERE m.thread_id = t.id
						            AND (lower(m.from_name) LIKE ?1 OR lower(m.from_email) LIKE ?1 OR lower(m.to_emails) LIKE ?1 OR lower(m.cc_emails) LIKE ?1 OR lower(m.text) LIKE ?1)
						       )
						     )
						   ORDER BY t.last_at DESC, t.id DESC LIMIT 12`
						: `SELECT t.id, t.subject, t.last_at,
						          COALESCE((SELECT COALESCE(NULLIF(m.from_name, ''), m.from_email) FROM inbox_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1), '') AS sender
						   FROM inbox_threads t
						   WHERE t.merged_into IS NULL
						   ORDER BY t.last_at DESC, t.id DESC LIMIT 12`,
					...(q ? [like] : [])
				).catch(() => [])
			: Promise.resolve([]),
		want('contact') && exec
			? all<{ id: number; name: string; organization: string; kind: string; status: string; amount: string }>(
					db,
					q
						? `SELECT id, name, organization, kind, status, amount FROM outreach
						   WHERE lower(name) LIKE ?1 OR lower(organization) LIKE ?1 OR lower(email) LIKE ?1 OR lower(outcome) LIKE ?1 OR lower(notes) LIKE ?1
						      OR EXISTS (SELECT 1 FROM outreach_people p WHERE p.outreach_id = outreach.id AND (lower(p.name) LIKE ?1 OR lower(p.role) LIKE ?1 OR lower(p.email) LIKE ?1))
						   ORDER BY updated_at DESC LIMIT 8`
						: `SELECT id, name, organization, kind, status, amount FROM outreach ORDER BY updated_at DESC LIMIT 8`,
					...(q ? [like] : [])
				).catch(() => [])
			: Promise.resolve([]),
		want('file')
			? all<{ key: string; name: string; folder: string; team_name: string | null }>(
					db,
					q
						? `SELECT f.key, f.name, f.folder, t.name AS team_name
						   FROM club_files f LEFT JOIN teams t ON t.id = f.team_id
						   WHERE f.removed_at = '' AND (lower(f.name) LIKE ?1 OR lower(f.folder) LIKE ?1)
						   ${exec ? '' : 'AND (f.team_id IS NULL OR f.team_id IN (SELECT value FROM json_each(?2)))'}
						   ORDER BY f.updated_at DESC LIMIT 8`
						: `SELECT f.key, f.name, f.folder, t.name AS team_name
						   FROM club_files f LEFT JOIN teams t ON t.id = f.team_id
						   WHERE f.removed_at = ''
						   ${exec ? '' : 'AND (f.team_id IS NULL OR f.team_id IN (SELECT value FROM json_each(?1)))'}
						   ORDER BY f.updated_at DESC LIMIT 8`,
					...(q ? [like] : []),
					...(exec ? [] : [JSON.stringify(teamIds)])
				).catch(() => [])
			: Promise.resolve([]),
		useSemantic && q.length >= 2 && env.AI
			? semanticSearchHub(env, v, q, (kind as EmbedKind | 'all') || 'all', 10).catch(() => [])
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
	for (const s of subteams) push({ kind: 'subteam', id: String(s.id), title: `${s.team_name} · ${s.name}`, subtitle: `Subteam of ${s.team_name}`, href: `/teams/${s.team_id}/subteams/${s.id}` });
	if (q && siteVarRows.length) {
		const mapBySec = new Map(siteVarRows.map((r) => [r.section, r]));
		for (const sec of SECTIONS) {
			const mapped = mapBySec.get(sec.key);
			if (!mapped) continue;
			const fieldText = sec.fields.map((f) => `${f.k} ${f.label}`).join(' ').toLowerCase();
			if (sec.key.includes(q) || sec.title.toLowerCase().includes(q) || sec.where.toLowerCase().includes(q) || fieldText.includes(q)) {
				push({
					kind: 'kb',
					id: `site:${sec.key}`,
					title: `${sec.title} (Website variable)`,
					subtitle: `${sec.fields.map((f) => f.label).slice(0, 4).join(' · ')} · on ${mapped.title}`,
					href: `/handbook/${mapped.slug}?edit#${sec.key}`
				});
			}
		}
	}
	for (const k of kbPages) {
		const isTeamDoc = k.team_id != null;
		const title = isTeamDoc && !/(document|doc|page)$/i.test(k.title.trim()) ? `${k.title} Team Document` : k.title;
		push({
			kind: 'kb',
			id: k.slug,
			title,
			subtitle: isTeamDoc ? 'Team document · Knowledge base' : `Knowledge base${k.area ? ` · ${k.area}` : ''}`,
			href: `/handbook/${k.slug}`
		});
	}
	for (const t of tasks) push({ kind: 'task', id: String(t.id), title: t.title, subtitle: `${t.assignee} · due ${t.due_date}`, href: `/tasks/${t.id}` });
	for (const b of boardTasks) push({ kind: 'board', id: b.id, title: b.title, subtitle: `${b.team_name} · due ${b.due_date}`, href: `/board-tasks/${b.id}` });
	for (const m of meetings) push({ kind: 'meeting', id: String(m.id), title: m.title, subtitle: m.date, href: `/meetings/${m.id}` });
	if (emails.length) {
		const emailMsgs = await all<{ thread_id: number; created_at: string; text: string }>(
			db,
			`SELECT thread_id, created_at, text FROM inbox_messages
			 WHERE thread_id IN (${emails.map(() => '?').join(', ')})`,
			...emails.map((e) => e.id)
		).catch(() => []);
		const byThread = new Map<number, { created_at: string; text: string }[]>();
		for (const m of emailMsgs) {
			const list = byThread.get(m.thread_id) ?? [];
			list.push(m);
			byThread.set(m.thread_id, list);
		}
		for (const e of emails) {
			const date = earliestThreadDate(byThread.get(e.id) ?? [], e.last_at);
			push({ kind: 'email', id: String(e.id), title: e.subject || '(no subject)', subtitle: [e.sender, date ? `Started ${date}` : ''].filter(Boolean).join(' · '), href: `/email/${e.id}` });
		}
	}
	for (const c of contacts) {
		const label = c.organization && c.name ? `${c.organization} (${c.name})` : c.organization || c.name;
		push({ kind: 'contact', id: String(c.id), title: label, subtitle: [c.kind, c.status, c.amount].filter(Boolean).join(' · '), href: `/outreach/${c.id}` });
	}
	for (const f of files) {
		push({ kind: 'file', id: f.key, title: f.name, subtitle: [f.team_name || 'Club file', f.folder].filter(Boolean).join(' · '), href: `/files/${encodeURIComponent(f.key)}` });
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
