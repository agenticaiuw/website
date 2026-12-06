import { error, json } from '@sveltejs/kit';
import { scopeLabel, statusLabel } from '$lib/decisions';
import { todayIn } from '$lib/dates';
import { canRunBusiness, isExec } from '$lib/perm';
import { all, BUSINESS_TEAM } from '$lib/server/db';
import { listVisibleDecisions } from '$lib/server/decisions';
import { earliestThreadDate } from '$lib/server/email-date';
import { semanticSearchHub, syncHubEmbeddings, type EmbedKind } from '$lib/server/embeddings';
import { pagesFor as kbPagesFor } from '$lib/server/knowledge';
import { SECTIONS } from '$lib/server/site/schema';
import type { RequestHandler } from './$types';

export type HubLinkItem = {
	kind: 'page' | 'person' | 'team' | 'subteam' | 'kb' | 'decision' | 'task' | 'board' | 'meeting' | 'update' | 'email' | 'contact' | 'file';
	id: string;
	title: string;
	subtitle: string;
	href: string;
	semantic?: boolean;
};

const STOP_WORDS = new Set([
	'the',
	'a',
	'an',
	'of',
	'in',
	'on',
	'for',
	'to',
	'at',
	'by',
	'within',
	'inside',
	'about',
	'with',
	'from',
	'my',
	'our',
	'page',
	'tab',
	'section',
	'link',
	'task',
	'tasks',
	'todo',
	'todos',
	'item',
	'items'
]);

const INTENT_MAP: Record<string, HubLinkItem['kind'][]> = {
	task: ['task', 'board'],
	tasks: ['task', 'board'],
	todo: ['task', 'board'],
	todos: ['task', 'board'],
	action: ['task', 'board'],
	board: ['board', 'task'],
	outreach: ['page', 'contact'],
	contact: ['contact', 'page'],
	contacts: ['contact', 'page'],
	grant: ['contact', 'page'],
	grants: ['contact', 'page'],
	sponsor: ['contact', 'page'],
	sponsors: ['contact', 'page'],
	page: ['page', 'kb'],
	tab: ['page'],
	email: ['email', 'page'],
	emails: ['email', 'page'],
	mail: ['email', 'page'],
	inbox: ['email', 'page'],
	meeting: ['meeting', 'page'],
	meetings: ['meeting', 'page'],
	file: ['file', 'page'],
	files: ['file', 'page'],
	photo: ['file', 'page'],
	photos: ['file', 'page'],
	doc: ['kb', 'page'],
	docs: ['kb', 'page'],
	handbook: ['kb', 'page'],
	kb: ['kb', 'page'],
	decision: ['decision', 'page'],
	decisions: ['decision', 'page'],
	rule: ['decision', 'kb'],
	rules: ['decision', 'kb'],
	policy: ['decision', 'kb'],
	person: ['person', 'page'],
	member: ['person', 'page'],
	members: ['person', 'page'],
	people: ['person', 'page']
};

function parseQuery(raw: string) {
	const cleaned = raw
		.trim()
		.toLowerCase()
		.replace(/['’]s\b/g, '')
		.replace(/[^\p{L}\p{N}@._/-]+/gu, ' ')
		.trim();
	const rawTokens = cleaned ? cleaned.split(/\s+/).filter(Boolean) : [];
	const boostKinds = new Set<HubLinkItem['kind']>();
	for (const tok of rawTokens) {
		for (const k of INTENT_MAP[tok] ?? []) boostKinds.add(k);
	}
	const contentTokens = rawTokens.filter((t) => !STOP_WORDS.has(t));
	const tokens = contentTokens.length > 0 ? contentTokens : rawTokens;
	return { raw: raw.trim().toLowerCase(), rawTokens, tokens, boostKinds };
}

function matchesAll(haystack: string, tokens: string[]): boolean {
	if (!tokens.length) return true;
	const lower = haystack.toLowerCase();
	return tokens.every((t) => lower.includes(t));
}

function sqlAndTokens(tokens: string[], exprs: string[]): { clause: string; params: string[] } {
	if (!tokens.length) return { clause: '1=1', params: [] };
	const clauses: string[] = [];
	const params: string[] = [];
	for (const t of tokens) {
		clauses.push(`(${exprs.map((e) => `lower(${e}) LIKE ?`).join(' OR ')})`);
		for (let i = 0; i < exprs.length; i++) params.push(`%${t}%`);
	}
	return { clause: clauses.join(' AND '), params };
}

type StaticPageDef = { id: string; title: string; subtitle: string; href: string; keywords: string; execOnly?: boolean; businessOnly?: boolean };

const HUB_PAGES: StaticPageDef[] = [
	{ id: 'home', title: 'Home', subtitle: 'Hub dashboard & your tasks', href: '/', keywords: 'home dashboard overview my tasks' },
	{ id: 'email', title: 'Email', subtitle: 'Shared club inbox (Open, Done, Sent)', href: '/email', keywords: 'email inbox mail sent open done messages', businessOnly: true },
	{ id: 'email-new', title: 'New email', subtitle: 'Compose & send from team@agenticaiuw.com', href: '/email/new', keywords: 'compose send new email broadcast newsletter', businessOnly: true },
	{ id: 'meetings', title: 'Meetings', subtitle: 'All club & team meetings', href: '/meetings', keywords: 'meetings calendar schedule events agendas' },
	{ id: 'decisions', title: 'Decisions', subtitle: 'Enforced mid-term club & team rules and votes', href: '/decisions', keywords: 'decisions rules policy active votes governance' },
	{ id: 'handbook', title: 'Knowledge base', subtitle: 'Club handbook, docs & website settings', href: '/handbook', keywords: 'knowledge base handbook wiki docs documentation' },
	{ id: 'people', title: 'People', subtitle: 'Active club members & roster', href: '/people', keywords: 'people members roster directory board' },
	{ id: 'tasks', title: 'Tasks', subtitle: 'All personal & team tasks', href: '/tasks', keywords: 'tasks todo action items' },
	{ id: 'photos', title: 'Photos', subtitle: 'Club photo gallery & albums', href: '/photos', keywords: 'photos pictures gallery images albums' },
	{ id: 'all-leads', title: 'All Leads', subtitle: 'Execs & team leads workspace', href: '/teams/leads', keywords: 'all leads team heads leadership' },
	{ id: 'club-needs', title: 'Club Needs Survey', subtitle: 'Member tools, API credits & availability form', href: '/forms/club-needs', keywords: 'club needs survey form api credits' },
	{ id: 'hive-iphone', title: 'Hive iPhone', subtitle: 'Register iPhone & install Hive iOS app', href: '/hive-iphone', keywords: 'hive iphone ios udid install app' },
	{ id: 'history', title: 'Edit history', subtitle: 'Site-wide change log & restore', href: '/history', keywords: 'edit history audit log changes restore', execOnly: true },
	{ id: 'connect', title: 'Connect', subtitle: 'Connect MCP, Claude & coding agents to the Hub', href: '/connect', keywords: 'connect mcp api token claude cursor' },
	{ id: 'settings', title: 'Settings', subtitle: 'Account & passkey settings', href: '/settings', keywords: 'settings account profile passkey' }
];

/** Fast authenticated keyword search across all Hub objects & pages; runs EmbeddingGemma semantic search when ?semantic=1. */
export const GET: RequestHandler = async ({ url, locals: { env, viewer: v } }) => {
	const rawQ = (url.searchParams.get('q') ?? '').trim();
	const kind = (url.searchParams.get('kind') ?? 'all').trim();
	const useSemantic = url.searchParams.get('semantic') === '1';
	const parsed = parseQuery(rawQ);
	const q = parsed.raw;
	const tokens = parsed.tokens;
	const db = env.DB;
	const exec = isExec(v);
	const business = canRunBusiness(v);
	const teamIds = [...v.teamIds];
	const want = (k: HubLinkItem['kind']) => kind === 'all' || kind === k;

	// Build SQL filters per entity using all content tokens (AND logic) so multi-word queries like
	// "zahra's tasks", "zahra social", "remzi", "business outreach" match accurately.
	const personSql = sqlAndTokens(tokens, ['name', 'email', 'title', 'major']);
	const teamSql = sqlAndTokens(tokens, ['name']);
	const subteamSql = sqlAndTokens(tokens, ['s.name', 't.name']);
	const taskSql = sqlAndTokens(tokens, ['t.title', 'a.name', "COALESCE(tm.name, '')", "COALESCE(t.details, '')"]);
	const boardSql = sqlAndTokens(tokens, [
		'b.title',
		"COALESCE(b.details, '')",
		'tm.name',
		"COALESCE((SELECT group_concat(m.name, ' ') FROM board_task_people bp JOIN members m ON m.id = bp.member_id WHERE bp.task_id = b.id), '')"
	]);
	const meetingSql = sqlAndTokens(tokens, ['m.title', 'm.date', "COALESCE(tm.name, '')"]);
	const contactSql = sqlAndTokens(tokens, [
		'name',
		'organization',
		'scope',
		'kind',
		'status',
		'email',
		'outcome',
		'notes',
		"COALESCE((SELECT group_concat(p.name || ' ' || p.role || ' ' || p.email, ' ') FROM outreach_people p WHERE p.outreach_id = outreach.id), '')"
	]);
	const fileSql = sqlAndTokens(tokens, ['f.name', 'f.folder', "COALESCE(f.photo_group, '')", "COALESCE(t.name, '')"]);

	const taskLimit = kind === 'task' || parsed.boostKinds.has('task') ? 16 : 8;
	const boardLimit = kind === 'board' || parsed.boostKinds.has('board') ? 12 : 6;
	const meetingLimit = kind === 'meeting' ? 30 : 5;
	const emailLimit = kind === 'email' ? 12 : 4;
	const contactLimit = kind === 'contact' || parsed.boostKinds.has('contact') ? 12 : 8;

	const emailTokenClauses = tokens.map(
		() =>
			`(lower(t.subject) LIKE ? OR EXISTS (SELECT 1 FROM inbox_messages m WHERE m.thread_id = t.id AND (lower(m.from_name) LIKE ? OR lower(m.from_email) LIKE ? OR lower(m.to_emails) LIKE ? OR lower(m.cc_emails) LIKE ? OR lower(m.text) LIKE ?)))`
	);
	const emailTokenParams = tokens.flatMap((t) => Array(6).fill(`%${t}%`));

	const [allActiveTeams, people, teams, subteams, kbPages, siteVarRows, tasks, boardTasks, meetings, emails, contacts, files, decisions, semanticHits] = await Promise.all([
		want('page')
			? all<{ id: number; name: string; kind: string; is_business: number }>(
					db,
					`SELECT id, name, kind, COALESCE(is_business, 0) AS is_business
					 FROM teams
					 WHERE archived = 0 ${exec ? '' : "AND kind != 'exec'"}
					 ORDER BY name`
				).catch(() => [])
			: Promise.resolve([]),
		want('person')
			? all<{ id: number; name: string; email: string; title: string }>(
					db,
					`SELECT id, name, email, COALESCE(title, '') AS title
					 FROM members
					 WHERE active = 1 AND ${personSql.clause}
					 ORDER BY name LIMIT 8`,
					...personSql.params
				).catch(() => [])
			: Promise.resolve([]),
		want('team')
			? all<{ id: number; name: string; kind: string }>(
					db,
					`SELECT id, name, kind FROM teams
					 WHERE archived = 0 ${exec ? '' : "AND kind != 'exec'"} AND ${teamSql.clause}
					 ORDER BY name LIMIT 8`,
					...teamSql.params
				).catch(() => [])
			: Promise.resolve([]),
		want('subteam')
			? all<{ id: number; team_id: number; team_name: string; name: string }>(
					db,
					`SELECT s.id, s.team_id, t.name AS team_name, s.name
					 FROM subteams s JOIN teams t ON t.id = s.team_id
					 WHERE s.archived = 0 AND t.archived = 0 AND ${subteamSql.clause}
					 ORDER BY t.name, s.name LIMIT 8`,
					...subteamSql.params
				).catch(() => [])
			: Promise.resolve([]),
		want('kb')
			? kbPagesFor(db, v)
					.then((pages) =>
						pages
							.filter((p) => matchesAll(`${p.title} ${p.slug} ${p.area ?? ''}`, tokens))
							.slice(0, 8)
					)
					.catch(() => [])
			: Promise.resolve([]),
		want('kb') && tokens.length > 0
			? all<{ section: string; slug: string; title: string }>(
					db,
					`SELECT f.section, p.slug, p.title FROM kb_website_fields f JOIN kb_pages p ON p.id = f.page_id WHERE p.removed_at = ''`
				).catch(() => [])
			: Promise.resolve([]),
		want('task')
			? all<{ id: number; title: string; assignee: string; due_date: string; status: string }>(
					db,
					`SELECT t.id, t.title, a.name AS assignee, t.due_date, t.status
					 FROM tasks t
					 JOIN members a ON a.id = t.assignee_id
					 LEFT JOIN teams tm ON tm.id = t.team_id
					 WHERE ${tokens.length ? "t.status != 'dropped'" : "t.status = 'open'"}
					   AND ${taskSql.clause}
					   ${exec ? '' : 'AND (t.assignee_id = ? OR t.team_id IN (SELECT value FROM json_each(?)))'}
					 ORDER BY CASE WHEN t.status = 'open' THEN 0 ELSE 1 END,
					          CASE WHEN t.status = 'open' THEN t.due_date END ASC,
					          t.due_date DESC, t.id DESC
					 LIMIT ${taskLimit}`,
					...taskSql.params,
					...(exec ? [] : [v.id, JSON.stringify(teamIds)])
				).catch(() => [])
			: Promise.resolve([]),
		want('board')
			? all<{ id: string; title: string; team_name: string; due_date: string; status: string; assignees: string }>(
					db,
					`SELECT b.id, b.title, tm.name AS team_name, b.due_date, b.status,
					        COALESCE((SELECT group_concat(m.name, ', ') FROM board_task_people bp JOIN members m ON m.id = bp.member_id WHERE bp.task_id = b.id), '') AS assignees
					 FROM board_tasks b
					 JOIN teams tm ON tm.id = b.team_id
					 WHERE ${tokens.length ? "b.status != 'dropped'" : "b.status != 'done' AND b.status != 'dropped'"}
					   AND ${boardSql.clause}
					   ${exec ? '' : 'AND b.team_id IN (SELECT value FROM json_each(?))'}
					 ORDER BY CASE WHEN b.status != 'done' THEN 0 ELSE 1 END,
					          CASE WHEN b.status != 'done' THEN b.due_date END ASC,
					          b.due_date DESC, b.created_at DESC
					 LIMIT ${boardLimit}`,
					...boardSql.params,
					...(exec ? [] : [JSON.stringify(teamIds)])
				).catch(() => [])
			: Promise.resolve([]),
		want('meeting')
			? all<{ id: number; title: string; date: string }>(
					db,
					`SELECT m.id, m.title, m.date
					 FROM meetings m
					 LEFT JOIN teams tm ON tm.id = m.team_id
					 WHERE ${meetingSql.clause}
					   ${exec ? '' : "AND (m.team_id IN (SELECT value FROM json_each(?)) OR m.kind = 'event')"}
					 ORDER BY CASE WHEN m.date >= ? THEN 0 ELSE 1 END,
					          CASE WHEN m.date >= ? THEN m.date END ASC,
					          m.date DESC, m.id DESC
					 LIMIT ${meetingLimit}`,
					...meetingSql.params,
					...(exec ? [] : [JSON.stringify(teamIds)]),
					todayIn(env.TIMEZONE),
					todayIn(env.TIMEZONE)
				).catch(() => [])
			: Promise.resolve([]),
		want('email') && business
			? all<{ id: number; subject: string; last_at: string; sender: string }>(
					db,
					`SELECT t.id, t.subject, t.last_at,
					        COALESCE((SELECT COALESCE(NULLIF(m.from_name, ''), m.from_email) FROM inbox_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1), '') AS sender
					 FROM inbox_threads t
					 WHERE t.merged_into IS NULL
					   ${emailTokenClauses.length ? `AND ${emailTokenClauses.join(' AND ')}` : ''}
					 ORDER BY t.last_at DESC, t.id DESC
					 LIMIT ${emailLimit}`,
					...emailTokenParams
				).catch(() => [])
			: Promise.resolve([]),
		want('contact') && business
			? all<{ id: number; name: string; organization: string; scope: string; kind: string; status: string; amount: string }>(
					db,
					`SELECT id, name, organization, scope, kind, status, amount
					 FROM outreach
					 WHERE ${contactSql.clause}
					 ORDER BY CASE WHEN priority = 'Focus' THEN 0 ELSE 1 END, updated_at DESC
					 LIMIT ${contactLimit}`,
					...contactSql.params
				).catch(() => [])
			: Promise.resolve([]),
		want('file')
			? all<{ key: string; name: string; folder: string; team_name: string | null }>(
					db,
					`SELECT f.key, f.name, f.folder, t.name AS team_name
					 FROM club_files f LEFT JOIN teams t ON t.id = f.team_id
					 WHERE f.removed_at = '' AND ${fileSql.clause}
					   ${exec ? '' : 'AND (f.team_id IS NULL OR f.team_id IN (SELECT value FROM json_each(?)))'}
					 ORDER BY f.updated_at DESC LIMIT 8`,
					...fileSql.params,
					...(exec ? [] : [JSON.stringify(teamIds)])
				).catch(() => [])
			: Promise.resolve([]),
		want('decision')
			? listVisibleDecisions(db, v, { status: 'all', limit: 60 })
					.then((rows) =>
						rows
							.filter((d) => matchesAll(`${d.title} ${d.rule} ${d.rationale} ${d.team_name ?? ''} ${d.owner_name ?? ''} ${d.scope} ${d.status}`, tokens))
							.slice(0, kind === 'decision' || parsed.boostKinds.has('decision') ? 16 : 6)
					)
					.catch(() => [])
			: Promise.resolve([]),
		useSemantic && q.length >= 2 && env.AI
			? semanticSearchHub(env, v, q, (kind as EmbedKind | 'all') || 'all', 10).catch(() => [])
			: Promise.resolve([])
	]);

	// Build searchable Hub pages + team sub-pages (e.g., Business · Outreach, Hardware · Files, etc.)
	const matchedPages: HubLinkItem[] = [];
	if (want('page')) {
		const pageSearchTokens = parsed.rawTokens.filter((t) => !['the', 'a', 'an', 'of', 'in', 'on', 'for', 'to', 'within', 'inside', 'page', 'tab', 'link'].includes(t));
		const effectivePageTokens = pageSearchTokens.length ? pageSearchTokens : tokens;

		for (const p of HUB_PAGES) {
			if (p.execOnly && !exec) continue;
			if (p.businessOnly && !business) continue;
			if (matchesAll(`${p.title} ${p.subtitle} ${p.keywords}`, effectivePageTokens)) {
				matchedPages.push({ kind: 'page', id: `page:${p.id}`, title: p.title, subtitle: p.subtitle, href: p.href });
			}
		}
		for (const tm of allActiveTeams) {
			const isBiz = !!tm.is_business || tm.name === BUSINESS_TEAM;
			const tabs: { key: string; label: string; keywords: string; show?: boolean }[] = [
				{ key: 'contacts', label: 'Outreach', keywords: 'outreach grants contacts sponsors partners crm funding', show: isBiz && business },
				{ key: 'tasks', label: 'Tasks', keywords: 'tasks board kanban unassigned backlog' },
				{ key: 'docs', label: 'Document', keywords: 'docs document handbook wiki notes' },
				{ key: 'meetings', label: 'Meetings', keywords: 'meetings schedule agendas' },
				{ key: 'files', label: 'Files', keywords: 'files library photos uploads' },
				{ key: 'members', label: 'Members', keywords: 'members roster people leads' }
			];
			for (const tb of tabs) {
				if (tb.show === false) continue;
				// When there's no query yet, only show top-level pages + Business Outreach so the picker stays tidy.
				if (!effectivePageTokens.length && !(isBiz && tb.key === 'contacts')) continue;
				const haystack = `${tm.name} ${tb.label} ${tb.keywords}`;
				if (matchesAll(haystack, effectivePageTokens)) {
					matchedPages.push({
						kind: 'page',
						id: `team:${tm.id}:${tb.key}`,
						title: `${tm.name} · ${tb.label}`,
						subtitle: `${tb.label} page on ${tm.name} team`,
						href: `/teams/${tm.id}?tab=${tb.key}`
					});
				}
			}
		}
	}

	const buckets: Record<HubLinkItem['kind'], HubLinkItem[]> = {
		page: matchedPages.slice(0, kind === 'page' ? 20 : 6),
		person: [],
		team: [],
		subteam: [],
		contact: [],
		kb: [],
		decision: [],
		task: [],
		board: [],
		meeting: [],
		update: [],
		file: [],
		email: []
	};

	for (const p of people) {
		buckets.person.push({ kind: 'person', id: String(p.id), title: p.name, subtitle: [p.title, p.email].filter(Boolean).join(' · '), href: `/people/${p.id}` });
	}
	for (const t of teams) {
		buckets.team.push({ kind: 'team', id: String(t.id), title: t.name, subtitle: t.kind === 'exec' ? 'Exec team' : 'Team', href: `/teams/${t.id}` });
	}
	for (const s of subteams) {
		buckets.subteam.push({ kind: 'subteam', id: String(s.id), title: `${s.team_name} · ${s.name}`, subtitle: `Subteam of ${s.team_name}`, href: `/teams/${s.team_id}/subteams/${s.id}` });
	}
	for (const c of contacts) {
		const label = c.organization && c.name ? `${c.organization} (${c.name})` : c.organization || c.name;
		buckets.contact.push({
			kind: 'contact',
			id: String(c.id),
			title: label,
			subtitle: [c.scope, c.kind, c.status, c.amount].filter(Boolean).join(' · ') || 'Outreach',
			href: `/outreach/${c.id}`
		});
	}
	if (tokens.length && siteVarRows.length) {
		const mapBySec = new Map(siteVarRows.map((r) => [r.section, r]));
		for (const sec of SECTIONS) {
			const mapped = mapBySec.get(sec.key);
			if (!mapped) continue;
			const fieldText = sec.fields.map((f) => `${f.k} ${f.label}`).join(' ');
			if (matchesAll(`${sec.key} ${sec.title} ${sec.where} ${fieldText}`, tokens)) {
				buckets.kb.push({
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
		buckets.kb.push({
			kind: 'kb',
			id: k.slug,
			title,
			subtitle: isTeamDoc ? 'Team document · Knowledge base' : `Knowledge base${k.area ? ` · ${k.area}` : ''}`,
			href: `/handbook/${k.slug}`
		});
	}
	for (const t of tasks) {
		const statusNote = t.status === 'done' ? ' · Done' : '';
		buckets.task.push({
			kind: 'task',
			id: String(t.id),
			title: t.title,
			subtitle: `${t.assignee} · due ${t.due_date}${statusNote}`,
			href: `/tasks/${t.id}`
		});
	}
	for (const b of boardTasks) {
		const statusNote = b.status === 'done' ? ' · Done' : '';
		const who = b.assignees ? `${b.team_name} · ${b.assignees}` : b.team_name;
		buckets.board.push({
			kind: 'board',
			id: b.id,
			title: b.title,
			subtitle: `${who} · due ${b.due_date}${statusNote}`,
			href: `/board-tasks/${b.id}`
		});
	}
	for (const d of decisions) {
		buckets.decision.push({
			kind: 'decision',
			id: String(d.id),
			title: d.title,
			subtitle: [statusLabel(d.status), scopeLabel(d), d.vote_summary].filter(Boolean).join(' · '),
			href: `/decisions/${d.id}`
		});
	}
	for (const m of meetings) {
		buckets.meeting.push({ kind: 'meeting', id: String(m.id), title: m.title, subtitle: m.date, href: `/meetings/${m.id}` });
	}
	for (const f of files) {
		buckets.file.push({ kind: 'file', id: f.key, title: f.name, subtitle: [f.team_name || 'Club file', f.folder].filter(Boolean).join(' · '), href: `/files/${encodeURIComponent(f.key)}` });
	}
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
			buckets.email.push({
				kind: 'email',
				id: String(e.id),
				title: e.subject || '(no subject)',
				subtitle: [e.sender, date ? `Started ${date}` : ''].filter(Boolean).join(' · '),
				href: `/email/${e.id}`
			});
		}
	}

	// Order results so high-signal entities (and any intent-boosted kinds like "zahra's tasks" or "business outreach")
	// always appear first and emails never drown out contacts, pages, or tasks.
	const baseOrder: HubLinkItem['kind'][] = ['page', 'decision', 'contact', 'person', 'team', 'subteam', 'kb', 'task', 'board', 'meeting', 'file', 'email', 'update'];
	const orderedKinds = [
		...baseOrder.filter((k) => parsed.boostKinds.has(k)),
		...baseOrder.filter((k) => !parsed.boostKinds.has(k))
	];

	const items: HubLinkItem[] = [];
	const seen = new Set<string>();
	const push = (item: HubLinkItem) => {
		const key = `${item.kind}:${item.id}`;
		if (seen.has(key)) return;
		seen.add(key);
		items.push(item);
	};

	for (const k of orderedKinds) {
		for (const item of buckets[k]) push(item);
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
