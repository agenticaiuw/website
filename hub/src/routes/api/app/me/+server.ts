import { json } from '@sveltejs/kit';
import { AHEAD_DAYS, boardJson, meetingJson, memberJson, MY_MEETINGS, PAST_DAYS, signInAgain, taskJson } from '$lib/server/app-api';
import { bearerMember } from '$lib/server/auth';
import { boardTasks } from '$lib/server/board';
import { all, loadViewer, TASK_SELECT } from '$lib/server/db';
import { liveValues } from '$lib/server/live';
import { addDays, formatTimeRange, todayIn } from '$lib/dates';
import { fillLive, hasLive } from '$lib/live';
import { isExec } from '$lib/perm';
import type { MeetingRow, TaskRow } from '$lib/types';

const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

export async function GET(e) {
	const env = e.locals.env;
	const member = await bearerMember(e);
	if (!member) return signInAgain();
	const viewer = await loadViewer(env.DB, member);
	const exec = isExec(viewer) ? 1 : 0;
	const today = todayIn(env.TIMEZONE);
	const since = addDays(today, -PAST_DAYS);
	const [tasks, board, meetings, teamRows, rosterRows, recurringRows, openTaskRows, kbRows, peopleRows] = await Promise.all([
		all<TaskRow>(
			env.DB,
			`${TASK_SELECT} WHERE t.assignee_id = ?1 AND (t.status = 'open' OR (t.status = 'done' AND t.completed_at >= ?2)) ORDER BY t.status = 'done', t.due_date, t.id`,
			member.id,
			since
		),
		boardTasks(env.DB, member.id, { assignee: member.id, openOrDoneSince: since }),
		all<MeetingRow>(env.DB, MY_MEETINGS, member.id, since, addDays(today, AHEAD_DAYS)),
		all<{ id: number; name: string; kind: string }>(
			env.DB,
			`SELECT t.id, t.name, t.kind FROM teams t
			 LEFT JOIN kb_pages p ON p.team_id = t.id AND p.removed_at = ''
			 WHERE t.archived = 0 AND (t.kind != 'exec' OR ?1 = 1)
			 ORDER BY t.kind = 'project', COALESCE(p.sort, 999999), t.name COLLATE NOCASE`,
			exec
		),
		all<{ team_id: number; name: string; role: string; is_lead: number; title: string }>(
			env.DB,
			`SELECT tm.team_id, m.name, m.role, tm.is_lead, COALESCE(tm.title, '') AS title
			 FROM team_members tm JOIN members m ON m.id = tm.member_id
			 WHERE m.active = 1
			 ORDER BY m.role = 'exec' DESC, tm.is_lead DESC, tm.title = '', m.name COLLATE NOCASE`
		),
		all<{ team_id: number; date: string; time: string; end_time: string; location: string }>(
			env.DB,
			`SELECT COALESCE(mt.team_id, m.team_id) AS team_id, m.date, m.time, m.end_time, m.location
			 FROM meetings m
			 LEFT JOIN meeting_teams mt ON mt.meeting_id = m.id
			 WHERE m.kind = 'meeting' AND m.series_id IS NOT NULL AND m.time != ''
			 ORDER BY CASE WHEN m.date >= ?1 THEN 0 ELSE 1 END, m.date ASC, m.time ASC`,
			today
		),
		all<{ team_id: number; n: number }>(
			env.DB,
			`SELECT team_id, SUM(n) AS n FROM (
				SELECT team_id, COUNT(*) AS n FROM tasks WHERE status = 'open' AND team_id IS NOT NULL GROUP BY team_id
				UNION ALL
				SELECT team_id, COUNT(*) AS n FROM board_tasks WHERE status IN ('open', 'in_progress') GROUP BY team_id
			) GROUP BY team_id`
		),
		all<{ id: number; slug: string; title: string; area: string; team_id: number | null; body: string | null; edited_at: string | null }>(
			env.DB,
			`SELECT p.id, p.slug, p.title, p.area, p.team_id,
				(SELECT body FROM kb_versions WHERE page_id = p.id ORDER BY id DESC LIMIT 1) AS body,
				(SELECT max(edited_at) FROM kb_versions WHERE page_id = p.id) AS edited_at
			 FROM kb_pages p LEFT JOIN teams t ON t.id = p.team_id
			 WHERE p.removed_at = '' AND (p.audience = 'members' OR ?1 = 1)
			   AND (p.team_id IS NULL OR (t.archived = 0 AND (t.kind != 'exec' OR ?1 = 1)))
			 ORDER BY p.sort, p.title`,
			exec
		),
		all<{ id: number; name: string; role: string; title: string; major: string; teams: string | null }>(
			env.DB,
			`SELECT m.id, m.name, m.role, COALESCE(m.title, '') AS title, COALESCE(m.major, '') AS major,
				(SELECT group_concat(t.name, ', ') FROM team_members tm JOIN teams t ON t.id = tm.team_id
				 WHERE tm.member_id = m.id AND t.archived = 0 AND (t.kind != 'exec' OR ?1 = 1)) AS teams
			 FROM members m
			 WHERE m.active = 1
			 ORDER BY m.role = 'exec' DESC, m.name COLLATE NOCASE`,
			exec
		)
	]);

	const rosterByTeam = new Map<number, { name: string; role: string }[]>();
	for (const r of rosterRows) {
		const role = r.role === 'exec' ? 'Head' : r.is_lead ? 'Lead' : r.title || 'Member';
		const list = rosterByTeam.get(r.team_id) ?? [];
		list.push({ name: r.name, role });
		rosterByTeam.set(r.team_id, list);
	}

	const meetingByTeam = new Map<number, string>();
	for (const r of recurringRows) {
		if (!r.team_id || meetingByTeam.has(r.team_id)) continue;
		const match = r.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
		if (!match) continue;
		const day = WEEKDAYS[new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12)).getUTCDay()];
		const range = formatTimeRange(r.time, r.end_time);
		const when = range ? `${day}, ${range}` : day;
		meetingByTeam.set(r.team_id, r.location ? `${when} · ${r.location}` : when);
	}

	const openCountByTeam = new Map(openTaskRows.map((r) => [r.team_id, r.n]));

	const teams = teamRows.map((t) => ({
		id: t.id,
		name: t.name,
		kind: t.kind,
		is_member: viewer.teamIds.has(t.id) || (t.kind === 'exec' && isExec(viewer)),
		meeting: meetingByTeam.get(t.id) ?? '',
		open_tasks: openCountByTeam.get(t.id) ?? 0,
		members: rosterByTeam.get(t.id) ?? []
	}));

	const live = kbRows.some((r) => hasLive(r.body) || r.team_id != null) ? await liveValues(env.DB).catch(() => ({} as Record<string, string>)) : {};
	const handbook = kbRows
		.map((r) => {
			const raw = r.body?.trim() ?? '';
			const filled = raw ? fillLive(raw, live) : '';
			const overview = r.team_id != null && !raw.includes(`{{team_overview:${r.team_id}}}`) ? live[`team_overview:${r.team_id}`] ?? '' : '';
			const body = [overview, filled].filter(Boolean).join('\n\n');
			return {
				id: r.id,
				slug: r.slug,
				title: r.title,
				area: r.area || 'General',
				body,
				edited_at: r.edited_at ?? ''
			};
		})
		.filter((d) => d.body.length > 0);

	const people = peopleRows.map((p) => ({
		id: p.id,
		name: p.name,
		role: p.role,
		title: p.title,
		major: p.major,
		teams: p.teams ?? ''
	}));

	return json({
		member: memberJson(member),
		today,
		timezone: env.TIMEZONE,
		app_url: env.APP_URL,
		tasks: [...tasks.map((t) => taskJson(t, env.APP_URL)), ...board.filter((b) => b.status !== 'dropped').map((b) => boardJson(b, env.APP_URL))].sort(
			(a, b) => Number(a.status === 'done') - Number(b.status === 'done') || a.due_date.localeCompare(b.due_date)
		),
		meetings: meetings.map((m) => meetingJson(m, env.APP_URL)),
		teams,
		handbook,
		people
	});
}
