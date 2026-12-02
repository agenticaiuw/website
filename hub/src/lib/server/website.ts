import { all, first, getMeta, setMeta } from './db.ts';
import { formatTimeRange } from '../dates.ts';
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

const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

/** Weekly meeting schedule per project team, read live from recurring meetings in the Hub. */
async function teamMeetingTimes(db: D1Database): Promise<Map<number, string>> {
	const out = new Map<number, string>();
	try {
		const rows = await all<{ team_id: number; date: string; time: string; end_time: string; location: string }>(
			db,
			`SELECT COALESCE(mt.team_id, m.team_id) AS team_id, m.date, m.time, m.end_time, m.location
			 FROM meetings m
			 LEFT JOIN meeting_teams mt ON mt.meeting_id = m.id
			 JOIN teams t ON t.id = COALESCE(mt.team_id, m.team_id)
			 WHERE t.kind = 'project' AND t.archived = 0
			   AND m.kind = 'meeting' AND m.series_id IS NOT NULL AND m.time != ''
			 ORDER BY CASE WHEN m.date >= date('now') THEN 0 ELSE 1 END, m.date ASC, m.time ASC`
		);
		for (const r of rows) {
			if (out.has(r.team_id)) continue;
			const m = r.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
			if (!m) continue;
			const day = WEEKDAYS[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)).getUTCDay()];
			const range = formatTimeRange(r.time, r.end_time);
			const when = range ? `${day}, ${range}` : day;
			out.set(r.team_id, r.location ? `${when} · ${r.location}` : when);
		}
	} catch {
		// Minimal unit-test schemas may not include meetings/meeting_teams.
	}
	return out;
}

/** What the website is built from: the newest version of each section, teams with their people from the hub. */
export async function siteFeed(db: D1Database) {
	const [content, teams, board, liveTeamCount, rawDiscord, rawMailing, meetingTimes] = await Promise.all([
		siteContent(db),
		hubTeams(db),
		boardPeople(db),
		projectTeamMemberCount(db),
		getMeta(db, LIVE_STAT_KEY.discord).catch(() => null),
		getMeta(db, LIVE_STAT_KEY.mailing).catch(() => null),
		teamMeetingTimes(db)
	]);
	// Teams come with their head, leads, and live weekly meeting time from the hub.
	const withPeople = withHubTeams(content.sections.teams, teams);
	content.sections.teams = {
		...withPeople,
		items: (withPeople.items as Record<string, unknown>[]).map((item) => {
			const meeting = meetingTimes.get(Number(item.team));
			return meeting ? { ...item, meeting } : item;
		})
	};
	const sections = content.sections;
	// Live exact counts for Discord, Google Group mailing list, and project teams so they never drift.
	const liveStats: Record<string, number> = {
		team: liveTeamCount,
		discord: parsePositiveInt(rawDiscord),
		mailing: parsePositiveInt(rawMailing)
	};
	if (Array.isArray(sections.stats?.items)) {
		sections.stats = {
			...sections.stats,
			items: (sections.stats.items as Record<string, unknown>[]).map((item) => {
				const k = String(item?.key ?? '').trim().toLowerCase();
				const live = liveStats[k];
				return live > 0 ? { ...item, n: live, approx: false } : item;
			})
		};
	}
	const cards = (sections.board.members ?? []) as Record<string, unknown>[];
	const entries = sections.teams.items as { team: number; k: string; short: string; heads: string[] }[];
	sections.board = { ...sections.board, members: cards.flatMap((card) => {
		const person = board.find((p) => card.member ? p.id === Number(card.member) : p.name === card.name);
		if (!person) return [];
		const headed = entries.filter((item) => item.heads.includes(person.name));
		const { member, ...profile } = card;
		return [{ ...profile, name: person.name, leads: headed.map((t) => t.short).join(' and '), subteam: headed[0]?.k ?? '' }];
	}) };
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
