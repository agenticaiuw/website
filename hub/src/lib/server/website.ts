import { all, first, getMeta, setMeta } from './db.ts';
import { formatTimeRange } from '../dates.ts';
import { nextTeamMeetings } from './meeting-times.ts';
import { countGroupMembers } from './google-group.ts';
import { hubTeams, sectionData, siteContent, withHubTeams } from './site/store.ts';
import type { Env } from '../types.ts';

/** The GitHub Action that builds the public website with this text and deploys it (.github/workflows/website.yml). */
const WORKFLOW = 'https://api.github.com/repos/agenticaiuw/website/actions/workflows/website.yml/dispatches';

const LIVE_STAT_KEY = {
	discord: 'live_stat_discord',
	discordAt: 'live_stat_discord_at',
	mailing: 'live_stat_mailing',
	mailingAt: 'live_stat_mailing_at'
} as const;
const LIVE_STAT_TTL_MS = 6 * 60 * 60 * 1000;

export const boardPeople = (db: D1Database) => all<{ id: number; name: string }>(db, "SELECT id, name FROM members WHERE active = 1 AND role = 'exec' ORDER BY name");

/** Live count of distinct active members on active project teams. */
export async function projectTeamMemberCount(db: D1Database): Promise<number> {
	const row = await first<{ n: number }>(
		db,
		`SELECT COUNT(DISTINCT tm.member_id) AS n
		 FROM team_members tm
		 JOIN members m ON m.id = tm.member_id
		 JOIN teams t ON t.id = tm.team_id
		 WHERE m.active = 1 AND t.archived = 0 AND t.kind = 'project'`
	).catch(() => null);
	return row?.n ?? 0;
}

/** Live count of distinct major combinations and individual majors among active official project team members only. */
export async function distinctMajorsInfo(db: D1Database): Promise<{ count: number; sample: string[] }> {
	const rows = await all<{ major: string }>(
		db,
		`SELECT DISTINCT TRIM(m.major) AS major
		 FROM team_members tm
		 JOIN members m ON m.id = tm.member_id
		 JOIN teams t ON t.id = tm.team_id
		 WHERE m.active = 1 AND t.archived = 0 AND t.kind = 'project' AND TRIM(COALESCE(m.major, '')) != ''`
	).catch(() => []);
	if (!rows.length) return { count: 0, sample: [] };
	const singles = new Map<string, { label: string; count: number }>();
	for (const r of rows) {
		for (const raw of r.major.split(/\s*(?:\+|,|&|\/|\band\b)\s*/i)) {
			const clean = raw.replace(/\s*\([^)]*\)\s*/g, '').trim();
			if (!clean || clean.length < 3 || clean.length > 40) continue;
			const key = clean.toLowerCase();
			const prev = singles.get(key);
			singles.set(key, { label: prev?.label ?? clean, count: (prev?.count ?? 0) + 1 });
		}
	}
	const sample = [...singles.values()]
		.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
		.map((v) => v.label)
		.slice(0, 12);
	return { count: singles.size, sample };
}

/** Hub photos explicitly toggled to show on the public website. */
export async function websitePhotos(db: D1Database, origin = 'https://hub.agenticaiuw.com') {
	const rows = await all<{ key: string; name: string; photo_group: string; taken_at: string; updated_at: string; website_team_id: number | null }>(
		db,
		`SELECT key, name, COALESCE(photo_group, '') AS photo_group, COALESCE(taken_at, '') AS taken_at, updated_at, website_team_id
		 FROM club_files
		 WHERE removed_at = '' AND show_on_website = 1 AND media_type LIKE 'image/%'
		 ORDER BY COALESCE(NULLIF(taken_at, ''), updated_at) DESC, name COLLATE NOCASE
		 LIMIT 48`
	).catch(() => []);
	return rows.map((r) => ({
		key: r.key,
		url: `${origin.replace(/\/+$/, '')}/api/site/photo/${r.key}`,
		group: r.photo_group,
		teamId: r.website_team_id,
		takenAt: (r.taken_at || r.updated_at || '').slice(0, 10)
	}));
}

/** Hub meetings/events explicitly toggled to publish on the public website. */
export async function publishedHubEvents(db: D1Database) {
	const rows = await all<{ title: string; kind: string; date: string; time: string; end_time: string; location: string; public_summary: string }>(
		db,
		`SELECT title, kind, date, time, end_time, location, COALESCE(public_summary, '') AS public_summary
		 FROM meetings
		 WHERE publish_website = 1
		 ORDER BY date ASC, time ASC
		 LIMIT 40`
	).catch(() => []);
	return rows.map((r) => ({
		date: r.date,
		dateEnd: '',
		time: r.time ? formatTimeRange(r.time, r.end_time) : '',
		kind: r.kind === 'event' ? 'Event' : 'Meeting',
		name: r.title,
		location: r.location,
		body: r.public_summary.trim()
	}));
}

/** Extracts the invite code from a public Discord invite URL (discord.gg/<code> or discord.com/invite/<code>). */
export function discordInviteCode(href: string): string | null {
	try {
		const u = new URL(href.trim());
		const host = u.hostname.toLowerCase().replace(/^www\./, '');
		const parts = u.pathname.split('/').filter(Boolean);
		if (host === 'discord.gg' && parts[0]) return parts[0];
		if ((host === 'discord.com' || host === 'discordapp.com') && parts[0] === 'invite' && parts[1]) return parts[1];
		return null;
	} catch {
		return null;
	}
}

/** Fetches the current server member count from the public Discord invite configured in the Knowledge Base. */
export async function fetchDiscordMemberCount(db: D1Database, fetchImpl: typeof fetch = fetch): Promise<number | null> {
	const { social } = await clubBranding(db);
	const inviteHref = social.find(([name, href]) => name.toLowerCase() === 'discord' || !!discordInviteCode(href))?.[1];
	const code = inviteHref ? discordInviteCode(inviteHref) : null;
	if (!code) return null;
	const res = await fetchImpl(`https://discord.com/api/v10/invites/${encodeURIComponent(code)}?with_counts=true`, {
		headers: { 'user-agent': 'DiscordBot (https://agenticaiuw.com, 1.0)', accept: 'application/json' }
	});
	if (!res.ok) {
		console.error('[stats] discord invite answered', res.status);
		return null;
	}
	const data = (await res.json().catch(() => ({}))) as { approximate_member_count?: unknown };
	const n = Number(data.approximate_member_count);
	return Number.isInteger(n) && n > 0 ? n : null;
}

const parsePositiveInt = (raw: string | null): number => {
	if (!raw) return 0;
	const n = Number(raw);
	return Number.isInteger(n) && n > 0 ? n : 0;
};

/** Refreshes cached Discord and Google Group member counts in meta (at most once every 6 hours unless forced). */
export async function syncCommunityStats(env: Env, opts: { force?: boolean; now?: number; fetchImpl?: typeof fetch } = {}) {
	const now = opts.now ?? Date.now();
	const [discordAt, mailingAt] = await Promise.all([
		getMeta(env.DB, LIVE_STAT_KEY.discordAt),
		getMeta(env.DB, LIVE_STAT_KEY.mailingAt)
	]);
	const stale = (at: string | null) => opts.force || !at || now - Date.parse(at) >= LIVE_STAT_TTL_MS || Number.isNaN(Date.parse(at));
	const nowIso = new Date(now).toISOString();

	const [discord, mailing] = await Promise.all([
		stale(discordAt)
			? fetchDiscordMemberCount(env.DB, opts.fetchImpl).catch((e) => {
					console.error('[stats] discord fetch failed:', e);
					return null;
				})
			: Promise.resolve(null),
		stale(mailingAt)
			? countGroupMembers(env).catch((e) => {
					console.error('[stats] google group count failed:', e);
					return null;
				})
			: Promise.resolve(null)
	]);

	const writes: Promise<unknown>[] = [];
	if (discord !== null && discord > 0) {
		writes.push(setMeta(env.DB, LIVE_STAT_KEY.discord, String(discord)), setMeta(env.DB, LIVE_STAT_KEY.discordAt, nowIso));
	}
	if (mailing !== null && mailing > 0) {
		writes.push(setMeta(env.DB, LIVE_STAT_KEY.mailing, String(mailing)), setMeta(env.DB, LIVE_STAT_KEY.mailingAt, nowIso));
	}
	if (writes.length) await Promise.all(writes);
	return { discord, mailing };
}

export const syncCommunityStatsQuietly = (env: Env) =>
	syncCommunityStats(env).catch((err) => console.error('[stats]', err instanceof Error ? err.message : err));

/** Club name, university, and social links read from the Knowledge Base (with safe fallbacks). */
export async function clubBranding(db: D1Database): Promise<{ name: string; university: string; social: [string, string][] }> {
	const [club, links] = await Promise.all([
		sectionData(db, 'club').catch(() => null),
		sectionData(db, 'links').catch(() => null)
	]);
	const name = (typeof club?.data.name === 'string' && club.data.name.trim()) || 'Agentic AI UW';
	const university = (typeof club?.data.university === 'string' && club.data.university.trim()) || 'University of Wisconsin–Madison';
	const rawSocial = Array.isArray(links?.data.social) ? (links.data.social as Record<string, unknown>[]) : [];
	const social = rawSocial
		.map((s) => [String(s?.name ?? '').trim(), String(s?.href ?? '').trim()] as [string, string])
		.filter(([n, h]) => !!n && /^https?:\/\//i.test(h));
	return { name, university, social };
}

/** The club's time zone, where no request is at hand. Matches TIMEZONE in wrangler.jsonc. */
const CLUB_TIMEZONE = 'America/Chicago';

// Minimal unit-test schemas may not include meetings/meeting_teams.
const nextMeetings = (db: D1Database) => nextTeamMeetings(db, CLUB_TIMEZONE).catch(() => new Map<number, string>());

/** Reads the club's "Who we are" page verbatim from the Hub Knowledge Base for the public homepage. */
async function whoWeAreFromKb(db: D1Database): Promise<{ title: string; intro: string[]; sections: { heading: string; paragraphs: string[] }[] }> {
	const row = await first<{ title: string; body: string | null }>(
		db,
		`SELECT p.title,
		        (SELECT v.body FROM kb_versions v WHERE v.page_id = p.id ORDER BY v.id DESC LIMIT 1) AS body
		 FROM kb_pages p
		 WHERE p.slug = 'what-we-are' AND p.removed_at = ''
		 LIMIT 1`
	).catch(() => null);
	if (!row?.body?.trim()) return { title: '', intro: [], sections: [] };
	const intro: string[] = [];
	const sections: { heading: string; paragraphs: string[] }[] = [];
	let current: { heading: string; paragraphs: string[] } | null = null;
	for (const raw of row.body.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
		const block = raw.trim();
		if (!block) continue;
		const lines = block
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean);
		if (!lines.length) continue;
		if (/^##\s+/.test(lines[0])) {
			const heading = lines[0].replace(/^##\s+/, '').trim();
			current = { heading, paragraphs: [] };
			sections.push(current);
			const rest = lines.slice(1).join(' ').trim();
			if (rest) current.paragraphs.push(rest);
		} else {
			const text = lines.join(' ').trim();
			if (current) current.paragraphs.push(text);
			else intro.push(text);
		}
	}
	return { title: row.title.trim(), intro, sections };
}

/** Reads the club's "Hive overview" page verbatim from the Hub Knowledge Base for the public homepage & Hive card. */
async function hiveOverviewFromKb(db: D1Database): Promise<string[]> {
	const row = await first<{ body: string | null }>(
		db,
		`SELECT (SELECT v.body FROM kb_versions v WHERE v.page_id = p.id ORDER BY v.id DESC LIMIT 1) AS body
		 FROM kb_pages p
		 WHERE p.slug = 'hive' AND p.removed_at = ''
		 LIMIT 1`
	).catch(() => null);
	if (!row?.body?.trim()) return [];
	return row.body
		.replace(/\r\n?/g, '\n')
		.split(/\n{2,}/)
		.map((b) =>
			b
				.split('\n')
				.map((l) => l.trim())
				.filter(Boolean)
				.join(' ')
				.trim()
		)
		.filter(Boolean);
}

/** What the website is built from: the newest version of each section, teams with their people from the hub. */
export async function siteFeed(db: D1Database, origin = 'https://hub.agenticaiuw.com') {
	const [content, teams, board, advisors, execTeam, memberLinks, liveTeamCount, majorsInfo, rawDiscord, rawMailing, meetings, photos, hubEvents, whoWeAre, hiveOverview] = await Promise.all([
		siteContent(db),
		hubTeams(db),
		boardPeople(db),
		all<{ id: number; name: string; title: string; linkedin: string }>(
			db,
			"SELECT id, name, COALESCE(title, '') AS title, TRIM(COALESCE(linkedin, '')) AS linkedin FROM members WHERE active = 1 AND lower(COALESCE(title, '')) LIKE '%advisor%' ORDER BY name"
		).catch(() => []),
		first<{ id: number; name: string; description: string }>(
			db,
			"SELECT id, name, COALESCE(description, '') AS description FROM teams WHERE kind = 'exec' AND archived = 0 ORDER BY id LIMIT 1"
		).catch(() => null),
		all<{ name: string; linkedin: string }>(
			db,
			"SELECT name, TRIM(linkedin) AS linkedin FROM members WHERE active = 1 AND TRIM(COALESCE(linkedin, '')) != ''"
		).catch(() => []),
		projectTeamMemberCount(db),
		distinctMajorsInfo(db),
		getMeta(db, LIVE_STAT_KEY.discord).catch(() => null),
		getMeta(db, LIVE_STAT_KEY.mailing).catch(() => null),
		nextMeetings(db),
		websitePhotos(db, origin),
		publishedHubEvents(db),
		whoWeAreFromKb(db),
		hiveOverviewFromKb(db)
	]);
	const photosByTeam = new Map<number, string[]>();
	for (const p of photos) {
		if (p.teamId) {
			const list = photosByTeam.get(p.teamId) ?? [];
			list.push(p.url);
			photosByTeam.set(p.teamId, list);
		}
	}
	// Teams come with their head, leads, next meeting, and team-assigned website photos from the hub.
	const withPeople = withHubTeams(content.sections.teams, teams);
	const teamItems = (withPeople.items as Record<string, unknown>[]).map((item) => {
		const tid = Number(item.team);
		const meeting = meetings.get(tid);
		const teamPhotos = photosByTeam.get(tid) ?? [];
		return { ...item, ...(meeting ? { meeting } : {}), ...(teamPhotos.length ? { photos: teamPhotos } : {}) };
	});
	const sections = content.sections;
	// Live exact counts for Discord, Google Group mailing list, project teams, and project-team majors so they never drift.
	const liveStats: Record<string, number> = {
		team: liveTeamCount,
		discord: parsePositiveInt(rawDiscord),
		mailing: parsePositiveInt(rawMailing),
		majors: majorsInfo.count
	};
	if (Array.isArray(sections.stats?.items)) {
		const updatedItems = (sections.stats.items as Record<string, unknown>[]).map((item) => {
			const k = String(item?.key ?? '').trim().toLowerCase();
			const live = liveStats[k];
			return live > 0 ? { ...item, n: live, approx: false } : item;
		});
		if (majorsInfo.count > 0 && !updatedItems.some((item) => String(item?.key ?? '').trim().toLowerCase() === 'majors')) {
			updatedItems.push({
				key: 'majors',
				n: majorsInfo.count,
				approx: false,
				label: 'majors across project team members',
				prose: 'majors across its project team members'
			});
		}
		sections.stats = { ...sections.stats, items: updatedItems };
	}
	const cards = (sections.board.members ?? []) as Record<string, unknown>[];
	const entries = teamItems as { team: number; k: string; short: string; heads: string[] }[];
	const boardMembers = cards.flatMap((card) => {
		const person = board.find((p) => card.member ? p.id === Number(card.member) : p.name === card.name);
		if (!person) return [];
		const headed = entries.filter((item) => item.heads.includes(person.name));
		const { member, ...profile } = card;
		return [{ ...profile, name: person.name, leads: headed.map((t) => t.short).join(' and '), subteam: headed[0]?.k ?? '' }];
	});
	for (const a of advisors) {
		if (boardMembers.some((m) => m.name === a.name)) continue;
		const title = a.title.trim().toLowerCase() === 'advisor' ? 'Faculty Advisor' : a.title.trim() || 'Faculty Advisor';
		const slug = a.name
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '');
		boardMembers.push({
			name: a.name,
			title,
			leads: '',
			subteam: '',
			linkedin: a.linkedin,
			officeHours: '',
			photo: slug ? `/images/board/${slug}.jpg` : '',
			blurb: ''
		});
	}
	sections.board = { ...sections.board, members: boardMembers };
	if (execTeam) {
		const execPhotos = photosByTeam.get(execTeam.id) ?? [];
		teamItems.unshift({
			k: 'exec',
			team: execTeam.id,
			name: execTeam.name,
			short: execTeam.name,
			line: execTeam.description,
			heads: boardMembers.length ? boardMembers.map((m) => m.name) : board.map((p) => p.name),
			leads: [],
			goals: [],
			code: [],
			...(execPhotos.length ? { photos: execPhotos } : {})
		});
	}
	const linkedinByName: Record<string, string> = {};
	for (const row of memberLinks) {
		if (/^https?:\/\/([a-z0-9-]+\.)?linkedin\.com\//i.test(row.linkedin)) linkedinByName[row.name] = row.linkedin;
	}
	for (const bm of boardMembers) {
		const url = typeof (bm as Record<string, unknown>).linkedin === 'string' ? String((bm as Record<string, unknown>).linkedin).trim() : '';
		if (url && /^https?:\/\/([a-z0-9-]+\.)?linkedin\.com\//i.test(url) && !linkedinByName[bm.name]) linkedinByName[bm.name] = url;
	}
	content.sections.teams = { ...withPeople, items: teamItems, linkedinByName };
	// Merge Hub meetings marked publish_website = 1 with manually curated website events (deduped by date + title).
	if (hubEvents.length) {
		const existing = Array.isArray(sections.events?.items) ? (sections.events.items as Record<string, unknown>[]) : [];
		const seen = new Set(existing.map((e) => `${String(e.date ?? '')}::${String(e.name ?? '').trim().toLowerCase()}`));
		const merged = [...existing];
		for (const ev of hubEvents) {
			const sig = `${ev.date}::${ev.name.trim().toLowerCase()}`;
			if (!seen.has(sig)) {
				seen.add(sig);
				merged.push(ev);
			}
		}
		merged.sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')));
		sections.events = { ...sections.events, items: merged };
	}
	// Attach website-enabled non-team photos whose photo_group matches an event (e.g. "Fall 2026 Club Kickoff" -> "Fall kickoff meeting").
	const eventPhotos = photos.filter((p) => !p.teamId && p.group);
	if (eventPhotos.length && Array.isArray(sections.events?.items)) {
		const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
		const stop = new Set(['2026', '2027', 'fall', 'spring', 'winter', 'summer', 'club', 'meeting', 'event', 'student', 'organization', 'the', 'and', 'for']);
		const tokens = (s: string) => norm(s).split(' ').filter((w) => w.length >= 3 && !stop.has(w));
		sections.events = {
			...sections.events,
			items: (sections.events.items as Record<string, unknown>[]).map((ev) => {
				const evToks = new Set(tokens(String(ev.name ?? '')));
				if (!evToks.size) return ev;
				const matched = eventPhotos
					.filter((p) => {
						const pToks = tokens(p.group);
						return pToks.some((t) => evToks.has(t));
					})
					.map((p) => p.url);
				return matched.length ? { ...ev, photos: matched } : ev;
			})
		};
	}
	sections.photos = { items: photos };
	sections.majors = majorsInfo;
	sections.whoWeAre = whoWeAre;
	sections.project = { ...sections.project, description: hiveOverview };
	// Club basics drives the homepage hero headline (motto) and statement so they're edited in one place.
	const clubMotto = String(sections.club?.motto ?? '').trim();
	const clubStatement = String(sections.club?.statement ?? '').trim();
	if (clubMotto || clubStatement) {
		sections.vision = {
			...sections.vision,
			...(clubMotto ? { label: clubMotto } : {}),
			...(clubStatement ? { text: clubStatement } : {})
		};
	}
	sections.join = { ...sections.join, lede: [sections.join.lede, sections.join.eligibility].filter(Boolean).join(' ') };
	return content;
}

async function sha256(s: string) {
	const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
	return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The website is plain files built with the hub's text, so it needs a rebuild whenever that text
 * changes. This starts one when the text differs from what the last rebuild was started for.
 * Runs after every form post and on every cron run. Without GITHUB_DISPATCH_TOKEN it does nothing.
 */
export async function rebuildWebsite(env: Env) {
	if (!env.GITHUB_DISPATCH_TOKEN) return;
	const digest = await sha256(JSON.stringify((await siteFeed(env.DB)).sections));
	if ((await getMeta(env.DB, 'website_rebuilt_for')) === digest) return;
	const res = await fetch(WORKFLOW, {
		method: 'POST',
		headers: {
			authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
			accept: 'application/vnd.github+json',
			'user-agent': 'agenticaiuw-hub',
			'x-github-api-version': '2022-11-28'
		},
		body: JSON.stringify({ ref: 'main' })
	});
	if (!res.ok) throw new Error(`GitHub answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
	await setMeta(env.DB, 'website_rebuilt_for', digest);
	console.log('[website] rebuild started');
}

/** Logs instead of throwing: a failed rebuild is retried on the next cron run. */
export const rebuildWebsiteQuietly = (env: Env) => rebuildWebsite(env).catch((err) => console.error('[website]', err instanceof Error ? err.message : err));
