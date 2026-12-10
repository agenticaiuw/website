import { addDays, clubTime, daysBetween, hourIn, isTime, todayIn, weekday } from '../dates.ts';
import { DEFAULT_TASK_REMINDERS_STR, hasReminder, OVERDUE_AFTER_DAYS, parseReminders, type TaskReminderKey } from '../tasks.ts';
import type { Env, Member, MeetingRow, TaskRow, Team } from '../types.ts';
import { surveyPath } from '../ui.ts';
import { signDoneLink } from './auth.ts';
import { all, first, getMeta, logTask, MEETING_EXPECTED, MEETING_SELECT, MEETING_TEAMS_JSON, meetingTeams, setMeta, TASK_SELECT, teamNames } from './db.ts';
import {
	andList, assignedEmail, canceledEmail, digestEmail, dueChangedEmail, meetingEmail, reminderEmail,
	TASK_SOON_HOURS, taskNoticeEmail, taskReminderEmail, teamAddedEmail, urgentEmail,
	type DigestData, type EmailTask, type MeetingChanges, type ReminderGroups
} from './emails.ts';
import { sendDueScheduled } from './inbox.ts';
import { sendMail, sendMeetingMail } from './mail.ts';
import { boardTaskHref, type BoardTask } from './tasks.ts';

export { TASK_SOON_HOURS } from './emails.ts';

export const SOON_DAYS = 1, ESCALATE_AFTER = 3, DAILY_OVERDUE_FOR = 3, SEND_HOUR = 9, URGENT_FROM_HOUR = 19, URGENT_EVERY_HOURS = 2, QUIET_FROM_HOUR = 1, QUIET_UNTIL_HOUR = 8, MEETING_SOON_HOURS = 1;
const SEND_TIME = '09:00', URGENT_SLACK_MINUTES = 15, HOUR_MS = 3_600_000, DAY_WINDOW_MS = 2 * HOUR_MS, SOON_WINDOW_MS = HOUR_MS / 2;

export type ReminderKind = 'overdue' | 'today' | 'soon';
export type UrgentKind = 'tonight' | 'overdue';
export type TimedKind = 'day' | 'soon';

export function reminderFor(
	due: string,
	lastReminderOn: string | null,
	today: string,
	reminders?: string | readonly TaskReminderKey[] | null,
	createdDay?: string | null
): ReminderKind | null {
	if (lastReminderOn === today) return null;
	const enabled = parseReminders(reminders), daysLeft = daysBetween(today, due);
	if (daysLeft > SOON_DAYS) return null;
	const leadDays = createdDay ? daysBetween(createdDay, due) : null;
	const smartDue = enabled.has('before') && !enabled.has('due') && leadDays === 1;
	if (daysLeft > 0) return enabled.has('before') && (leadDays === null || leadDays >= 2) && !(lastReminderOn !== null && lastReminderOn >= addDays(due, -SOON_DAYS)) ? 'soon' : null;
	if (daysLeft === 0) return enabled.has('due') || smartDue ? 'today' : null;
	if (enabled.has('overdue')) return lastReminderOn === null || -daysLeft <= DAILY_OVERDUE_FOR || daysBetween(lastReminderOn, today) >= 3 ? 'overdue' : null;
	return enabled.has('after') && daysLeft === -OVERDUE_AFTER_DAYS ? 'overdue' : null;
}

export function urgentReminderFor(t: { due_date: string; urgent_until: string | null; reminded_at: string | null }, now: Date, today: string, hour: number, dueAt: number | null = null): UrgentKind | null {
	if (t.urgent_until && now.getTime() >= Date.parse(t.urgent_until)) return null;
	if (hour >= QUIET_FROM_HOUR && hour < QUIET_UNTIL_HOUR) return null;
	if (dueAt !== null ? now.getTime() < dueAt : today < t.due_date || (today === t.due_date && hour < URGENT_FROM_HOUR)) return null;
	if (t.reminded_at && now.getTime() - Date.parse(t.reminded_at) < (URGENT_EVERY_HOURS * 60 - URGENT_SLACK_MINUTES) * 60_000) return null;
	return dueAt === null && today === t.due_date ? 'tonight' : 'overdue';
}

export const remindKey = (x: { date: string; time: string }) => `${x.date} ${x.time}`;

export function reminderTimes(x: { date: string; time: string }, soonHours: number, timeZone: string) {
	if (!isTime(x.time)) return { day: clubTime(addDays(x.date, -1), SEND_TIME, timeZone), soon: clubTime(x.date, SEND_TIME, timeZone), start: null };
	const start = clubTime(x.date, x.time, timeZone);
	return { day: start - 24 * HOUR_MS, soon: start - soonHours * HOUR_MS, start };
}

export function timedReminderFor(x: { date: string; time: string; created_at: string; reminded_day_for: string | null; reminded_soon_for: string | null }, now: Date, soonHours: number, timeZone: string): TimedKind | null {
	const t = now.getTime(), made = Date.parse(x.created_at), key = remindKey(x), at = reminderTimes(x, soonHours, timeZone);
	if (x.reminded_soon_for === key) return null;
	if (t >= at.soon) return t < Math.min(at.soon + SOON_WINDOW_MS, at.start ?? Infinity) && made < at.soon ? 'soon' : null;
	if (x.reminded_day_for === key) return null;
	return t >= at.day && t < Math.min(at.day + DAY_WINDOW_MS, at.soon) && made < at.day ? 'day' : null;
}

export const shouldEscalate = (t: { due_date: string; escalated_on: string | null; assigned_by: number | null; assignee_id: number }, today: string) =>
	t.escalated_on === null && t.assigned_by !== null && t.assigned_by !== t.assignee_id && daysBetween(t.due_date, today) >= ESCALATE_AFTER;

const TASK_WITH_ACTIVE = TASK_SELECT.replace('b.name AS assigner_name', 'b.name AS assigner_name, a.active AS assignee_active');
const markReminded = (db: D1Database, taskId: number, today: string, nowIsoStr: string, detail: string) => [
	db.prepare('UPDATE tasks SET last_reminder_on = ?, reminded_at = ?, reminders_sent = reminders_sent + 1 WHERE id = ?').bind(today, nowIsoStr, taskId),
	logTask(db, taskId, null, 'reminder', detail)
];

async function emailTask(env: Env, t: TaskRow, opts: { withDone?: boolean; withAssignee?: boolean } = {}): Promise<EmailTask> {
	return {
		id: t.id, title: t.title, due_date: t.due_date, due_time: t.due_time, team_name: t.team_name, meeting_title: t.meeting_title,
		assignee_name: opts.withAssignee ? t.assignee_name : undefined,
		url: t.club_needs_form && !opts.withAssignee ? env.APP_URL + surveyPath : `${env.APP_URL}/tasks/${t.id}`,
		doneUrl: opts.withDone && !t.club_needs_form ? `${env.APP_URL}/done?t=${await signDoneLink(env, t.id, t.assignee_id)}` : undefined
	};
}

type ReminderRow = TaskRow & { assignee_active: number; assigner_email: string | null; assigner_active: number | null };
type BoardReminder = { task_id: string; member_id: number; name: string; email: string; title: string; due_date: string; created_at: string; team_name: string; last_reminder_on: string | null };

const dayOf = (iso: string | null | undefined, tz: string) => {
	if (!iso) return null;
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? null : todayIn(tz, d);
};

export async function runDailyReminders(env: Env, now = new Date()) {
	const today = todayIn(env.TIMEZONE, now), cutoff = addDays(today, SOON_DAYS);
	const [tasks, board] = await Promise.all([
		all<ReminderRow>(env.DB, TASK_SELECT.replace('b.name AS assigner_name', 'b.name AS assigner_name, b.email AS assigner_email, b.active AS assigner_active, a.active AS assignee_active') + " WHERE t.status = 'open' AND t.due_date <= ? ORDER BY t.due_date, t.id", cutoff),
		all<BoardReminder>(env.DB, `SELECT t.id AS task_id, m.id AS member_id, m.name, m.email, t.title, t.due_date, t.created_at, tm.name AS team_name, n.last_reminder_on FROM board_tasks t JOIN teams tm ON tm.id = t.team_id JOIN board_task_recipients r ON r.task_id = t.id JOIN members m ON m.id = r.member_id LEFT JOIN board_task_reminders n ON n.task_id = t.id AND n.member_id = m.id WHERE t.status IN ('open', 'in_progress') AND m.active = 1 AND t.due_date <= ? ORDER BY t.due_date, t.id`, cutoff)
	]);

	type Bucket = { name: string; email: string; groups: ReminderGroups; reminded: { id: number; kind: ReminderKind }[]; escalated: ReminderRow[]; board: { task: BoardReminder; kind: ReminderKind }[] };
	const buckets = new Map<number, Bucket>();
	const bucket = (id: number, name: string, email: string) =>
		buckets.get(id) ?? buckets.set(id, { name, email, groups: { overdue: [], hours: [], today: [], soon: [], followUp: [] }, reminded: [], escalated: [], board: [] }).get(id)!;

	for (const t of tasks) {
		const daily = t.assignee_active ? reminderFor(t.due_date, t.last_reminder_on, today, t.reminders, dayOf(t.created_at, env.TIMEZONE)) : null;
		const kind = isTime(t.due_time) && daily !== 'overdue' ? null : daily;
		if (kind) {
			const b = bucket(t.assignee_id, t.assignee_name, t.assignee_email);
			b.groups[kind].push(await emailTask(env, t, { withDone: true }));
			b.reminded.push({ id: t.id, kind });
		}
		if (shouldEscalate(t, today) && t.assigner_active && t.assigner_email) {
			const b = bucket(t.assigned_by!, t.assigner_name ?? '', t.assigner_email);
			b.groups.followUp.push(await emailTask(env, t, { withAssignee: true }));
			b.escalated.push(t);
		}
	}
	for (const task of board) {
		const kind = reminderFor(task.due_date, task.last_reminder_on, today, undefined, dayOf(task.created_at, env.TIMEZONE));
		if (kind) bucket(task.member_id, task.name, task.email).board.push({ task, kind });
	}

	let sent = 0, failed = 0;
	const label = { overdue: 'Overdue reminder emailed', today: 'Due-today reminder emailed', soon: 'Due-soon reminder emailed' };
	for (const b of buckets.values()) {
		const claims = b.board.length
			? await env.DB.batch(b.board.map(({ task }) => env.DB.prepare(`INSERT INTO board_task_reminders (task_id, member_id, last_reminder_on) SELECT ?1, ?2, ?3 FROM board_tasks t JOIN board_task_recipients r ON r.task_id = t.id JOIN members m ON m.id = r.member_id WHERE t.id = ?1 AND m.id = ?2 AND m.active = 1 AND t.status IN ('open', 'in_progress') AND t.due_date = ?4 ON CONFLICT(task_id, member_id) DO UPDATE SET last_reminder_on = excluded.last_reminder_on WHERE board_task_reminders.last_reminder_on IS ?5`).bind(task.task_id, task.member_id, today, task.due_date, task.last_reminder_on)))
			: [];
		const claimed = b.board.filter((_, i) => claims[i].meta.changes > 0);
		for (const { task, kind } of claimed) b.groups[kind].push({ id: task.task_id, title: task.title, due_date: task.due_date, team_name: task.team_name, meeting_title: null, url: env.APP_URL + boardTaskHref(task.task_id) });
		if (!claimed.length && !b.reminded.length && !b.escalated.length) continue;
		const res = await sendMail(env, { to: { name: b.name, email: b.email }, kind: 'reminder', ...reminderEmail(b.name, b.groups, today, env.APP_URL) });
		if (!res.ok) {
			failed++;
			if (claimed.length) await env.DB.batch(claimed.map(({ task }) => task.last_reminder_on === null ? env.DB.prepare('DELETE FROM board_task_reminders WHERE task_id = ? AND member_id = ? AND last_reminder_on = ?').bind(task.task_id, task.member_id, today) : env.DB.prepare('UPDATE board_task_reminders SET last_reminder_on = ? WHERE task_id = ? AND member_id = ? AND last_reminder_on = ?').bind(task.last_reminder_on, task.task_id, task.member_id, today)));
			continue;
		}
		sent++;
		if (b.reminded.length || b.escalated.length) {
			await env.DB.batch([
				...b.reminded.flatMap((r) => markReminded(env.DB, r.id, today, now.toISOString(), label[r.kind])),
				...b.escalated.flatMap((t) => [env.DB.prepare('UPDATE tasks SET escalated_on = ? WHERE id = ?').bind(today, t.id), logTask(env.DB, t.id, null, 'escalated', `${t.assigner_name} was emailed that this is ${daysBetween(t.due_date, today)} days overdue`)])
			]);
		}
	}
	return { today, sent, failed };
}

export async function runUrgentReminders(env: Env, now = new Date()) {
	const today = todayIn(env.TIMEZONE, now), hour = hourIn(env.TIMEZONE, now);
	const tasks = await all<TaskRow & { assignee_active: number }>(env.DB, `${TASK_WITH_ACTIVE} WHERE t.status = 'open' AND t.urgent = 1 AND t.due_date <= ? ORDER BY t.due_date, t.id`, today);
	const byPerson = new Map<number, { name: string; email: string; tonight: EmailTask[]; overdue: EmailTask[]; ids: number[] }>();
	for (const t of tasks) {
		const kind = t.assignee_active ? urgentReminderFor(t, now, today, hour, isTime(t.due_time) ? clubTime(t.due_date, t.due_time, env.TIMEZONE) : null) : null;
		if (!kind) continue;
		const b = byPerson.get(t.assignee_id) ?? byPerson.set(t.assignee_id, { name: t.assignee_name, email: t.assignee_email, tonight: [], overdue: [], ids: [] }).get(t.assignee_id)!;
		b[kind].push(await emailTask(env, t, { withDone: true }));
		b.ids.push(t.id);
	}
	let sent = 0, failed = 0;
	for (const b of byPerson.values()) {
		const res = await sendMail(env, { to: { name: b.name, email: b.email }, kind: 'reminder', ...urgentEmail(b.name, b.tonight, b.overdue, today, env.APP_URL) });
		if (!res.ok) { failed++; continue; }
		sent++;
		await env.DB.batch(b.ids.flatMap((id) => markReminded(env.DB, id, today, now.toISOString(), 'Urgent reminder emailed')));
	}
	return { sent, failed };
}

export async function sendExecDigest(env: Env, now = new Date()) {
	const today = todayIn(env.TIMEZONE, now);
	const [open, done, meetings, execs] = await Promise.all([
		all<TaskRow>(env.DB, `${TASK_SELECT} WHERE t.status = 'open' AND t.due_date < ? ORDER BY a.name COLLATE NOCASE, t.due_date`, addDays(today, 7)),
		first<{ n: number }>(env.DB, "SELECT COUNT(*) AS n FROM tasks WHERE status = 'done' AND completed_at >= ?", new Date(now.getTime() - 7 * 86_400_000).toISOString()),
		all<Pick<MeetingRow, 'id' | 'title' | 'team_id' | 'team_name' | 'team_kind' | 'teams_json' | 'date' | 'time' | 'end_time'> & { present: number; total: number }>(env.DB, `SELECT m.id, m.title, m.date, m.time, m.end_time, m.team_id, tm.name AS team_name, tm.kind AS team_kind, ${MEETING_TEAMS_JSON}, (SELECT COUNT(*) FROM attendance x WHERE x.meeting_id = m.id AND x.status IN ('present', 'late')) AS present, (SELECT COUNT(*) FROM attendance x WHERE x.meeting_id = m.id) AS total FROM meetings m JOIN teams tm ON tm.id = m.team_id WHERE m.date >= ? AND m.date < ? ORDER BY m.date, m.time`, addDays(today, -7), today),
		all<Member>(env.DB, "SELECT * FROM members WHERE role = 'exec' AND active = 1")
	]);
	const overdueByPerson: DigestData['overdueByPerson'] = [], dueThisWeek: EmailTask[] = [];
	for (const t of open) {
		if (t.due_date < today) {
			let p = overdueByPerson.find((x) => x.name === t.assignee_name);
			if (!p) overdueByPerson.push((p = { name: t.assignee_name, tasks: [] }));
			p.tasks.push(await emailTask(env, t));
		} else dueThisWeek.push(await emailTask(env, t, { withAssignee: true }));
	}
	dueThisWeek.sort((a, b) => a.due_date.localeCompare(b.due_date));
	const data: DigestData = { overdueByPerson, dueThisWeek, doneLastWeek: done?.n ?? 0, meetings: meetings.map((m) => ({ ...m, team_name: teamNames(m), url: `${env.APP_URL}/meetings/${m.id}` })) };
	let sent = 0;
	for (const e of execs) if ((await sendMail(env, { to: { name: e.name, email: e.email }, kind: 'digest', ...digestEmail(e.name, data, today, env.APP_URL) })).ok) sent++;
	await setMeta(env.DB, 'last_digest_on', today);
	return { sent };
}

export const meetingPeople = (db: D1Database, m: Pick<MeetingRow, 'id'>) =>
	all<Member>(db, `SELECT * FROM members mb WHERE mb.active = 1 AND (EXISTS (SELECT 1 FROM meetings WHERE id = ?1 AND kind = 'event') OR ${MEETING_EXPECTED}) ORDER BY mb.name COLLATE NOCASE`, m.id);
export const emailMeeting = (m: MeetingRow) => ({ ...m, team_names: meetingTeams(m).map((t) => t.name) });

export async function announceMeeting(env: Env, m: MeetingRow, opts: { mode?: 'new' | 'changed' | 'added'; changes?: MeetingChanges; repeats?: string; only?: number[]; why?: { reason: string; by: string } } = {}) {
	const mode = opts.mode ?? 'new', people = (await meetingPeople(env.DB, m)).filter((p) => !opts.only || opts.only.includes(p.id));
	if (!people.length) return { sent: 0, error: '' };
	const msg = meetingEmail(null, emailMeeting(m), todayIn(env.TIMEZONE), env.APP_URL, { announce: true, changed: mode === 'changed' ? (opts.changes ?? {}) : undefined, added: mode === 'added', repeats: opts.repeats, why: opts.why });
	return sendMeetingMail(env, people, `meeting-${mode}`, msg);
}

export async function sendMeetingReminders(env: Env, now = new Date()) {
	const today = todayIn(env.TIMEZONE, now);
	const meetings = await all<MeetingRow>(env.DB, `${MEETING_SELECT} WHERE m.date IN (?1, ?2) ORDER BY m.date, m.time`, today, addDays(today, 1));
	let sent = 0, failed = 0;
	for (const m of meetings) {
		const kind = timedReminderFor(m, now, MEETING_SOON_HOURS, env.TIMEZONE);
		if (!kind) continue;
		const col = kind === 'day' ? 'reminded_day_for' : 'reminded_soon_for';
		if (!(await env.DB.prepare(`UPDATE meetings SET ${col} = ?1 WHERE id = ?2 AND ${col} IS NOT ?1`).bind(remindKey(m), m.id).run()).meta.changes) continue;
		const people = await meetingPeople(env.DB, m);
		if (!people.length) continue;
		const res = await sendMeetingMail(env, people, 'meeting', meetingEmail(null, emailMeeting(m), today, env.APP_URL, { soon: kind === 'soon' && isTime(m.time) }));
		sent += res.sent;
		failed += res.failed;
	}
	return { sent, failed };
}

export async function runTimedTaskReminders(env: Env, now = new Date()) {
	const today = todayIn(env.TIMEZONE, now);
	const tasks = await all<TaskRow & { assignee_active: number }>(env.DB, `${TASK_WITH_ACTIVE} WHERE t.status = 'open' AND t.due_time != '' AND t.due_date IN (?1, ?2) ORDER BY t.due_date, t.due_time, t.id`, today, addDays(today, 1));
	const byPerson = new Map<number, { name: string; email: string; due: { task: TaskRow; kind: TimedKind }[] }>();
	for (const t of tasks) {
		const raw = t.assignee_active ? timedReminderFor({ ...t, date: t.due_date, time: t.due_time }, now, TASK_SOON_HOURS, env.TIMEZONE) : null;
		const enabled = parseReminders(t.reminders);
		const createdDay = dayOf(t.created_at, env.TIMEZONE), leadDays = createdDay ? daysBetween(createdDay, t.due_date) : null;
		const smartDue = enabled.has('before') && !enabled.has('due') && leadDays === 1;
		const kind =
			raw === 'day' && (!enabled.has('before') || (leadDays !== null && leadDays < 2))
				? null
				: raw === 'soon' && !enabled.has('due') && !smartDue
					? null
					: raw;
		if (!kind) continue;
		(byPerson.get(t.assignee_id) ?? byPerson.set(t.assignee_id, { name: t.assignee_name, email: t.assignee_email, due: [] }).get(t.assignee_id)!).due.push({ task: t, kind });
	}
	const col = (kind: TimedKind) => (kind === 'day' ? 'reminded_day_for' : 'reminded_soon_for');
	let sent = 0, failed = 0;
	for (const b of byPerson.values()) {
		const claims = await env.DB.batch(b.due.map(({ task, kind }) => env.DB.prepare(`UPDATE tasks SET ${col(kind)} = ?1 WHERE id = ?2 AND status = 'open' AND ${col(kind)} IS NOT ?1`).bind(remindKey({ date: task.due_date, time: task.due_time }), task.id)));
		const claimed = b.due.filter((_, i) => claims[i].meta.changes > 0);
		if (!claimed.length) continue;
		const groups: ReminderGroups = { overdue: [], hours: [], today: [], soon: [], followUp: [] };
		for (const { task, kind } of claimed) (kind === 'soon' ? groups.hours : groups.soon).push(await emailTask(env, task, { withDone: true }));
		const res = await sendMail(env, { to: { name: b.name, email: b.email }, kind: 'reminder', ...reminderEmail(b.name, groups, today, env.APP_URL) });
		if (!res.ok) {
			failed++;
			await env.DB.batch(claimed.map(({ task, kind }) => env.DB.prepare(`UPDATE tasks SET ${col(kind)} = ? WHERE id = ?`).bind(task[col(kind)], task.id)));
			continue;
		}
		sent++;
		await env.DB.batch(claimed.flatMap(({ task, kind }) => markReminded(env.DB, task.id, today, now.toISOString(), kind === 'day' ? 'Day-before reminder emailed' : `${TASK_SOON_HOURS}-hours-before reminder emailed`)));
	}
	return { sent, failed };
}

export async function makeRepeatingTasks(env: Env, today: string, dailyOnly = false) {
	const db = env.DB;
	const due = await all<TaskRow>(db, `${TASK_SELECT} WHERE t.repeat_days > 0 AND t.repeated = 0 AND (t.due_date < ?1 OR (t.repeat_days > 1 AND t.due_date = ?1))${dailyOnly ? ' AND t.repeat_days = 1' : ''} ORDER BY t.id`, today);
	const groups = new Map<number, TaskRow[]>();
	for (const t of due) (groups.get(t.group_id ?? t.id) ?? groups.set(t.group_id ?? t.id, []).get(t.group_id ?? t.id)!).push(t);
	let made = 0;
	for (const copies of groups.values()) {
		const t = copies[0], daily = t.repeat_days === 1;
		await db.prepare('UPDATE tasks SET repeated = 1 WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(copies.map((o) => o.id))).run();
		let next = addDays(t.due_date, t.repeat_days);
		while (daily ? next < today : next <= today) next = addDays(next, t.repeat_days);
		if (t.repeat_until && next > t.repeat_until) continue;
		const ids: number[] = [];
		for (const o of copies) {
			if (o.status === 'dropped') continue;
			const res = await db.prepare('INSERT INTO tasks (title, details, assignee_id, assigned_by, team_id, meeting_id, due_date, due_time, urgent, reminders, repeat_days, repeat_until, club_needs_form, club_needs_response) SELECT ?, ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM members WHERE id = ? AND active = 1')
				.bind(o.title, o.details, o.assigned_by, o.team_id, o.meeting_id, next, o.due_time, o.urgent, o.reminders ?? DEFAULT_TASK_REMINDERS_STR, o.repeat_days, o.repeat_until, o.club_needs_form ?? 0, o.club_needs_response ?? null, o.assignee_id).run();
			if (!res.meta.changes) continue;
			const id = Number(res.meta.last_row_id);
			ids.push(id);
			await logTask(db, id, null, 'created', `Repeats ${daily ? 'daily' : t.repeat_days === 14 ? 'every 2 weeks' : 'weekly'}: the one after ${o.due_date}`).run();
		}
		if (!ids.length) continue;
		if (ids.length > 1) await db.prepare('UPDATE tasks SET group_id = ? WHERE id IN (SELECT value FROM json_each(?))').bind(ids[0], JSON.stringify(ids)).run();
		made += ids.length;
		if (!daily) await notifyAssigned(env, { id: t.assigned_by ?? 0, name: t.assigner_name ?? 'The club hub' }, ids);
	}
	return made;
}

export async function scheduled(env: Env, now = new Date()) {
	const hour = hourIn(env.TIMEZONE, now), today = todayIn(env.TIMEZONE, now);
	if (now.getUTCMinutes() === 0) {
		const repeats = await makeRepeatingTasks(env, today, hour !== SEND_HOUR);
		if (repeats) console.log(`[repeats] ${today} ${hour}:00: ${repeats} made`);
		if (hour === SEND_HOUR) {
			const r = await runDailyReminders(env, now);
			console.log(`[reminders] ${today}: ${r.sent} sent, ${r.failed} failed`);
			if (weekday(today) === 1 && (await getMeta(env.DB, 'last_digest_on')) !== today) console.log(`[digest] sent to ${(await sendExecDigest(env, now)).sent} execs`);
		}
		const u = await runUrgentReminders(env, now);
		if (u.sent || u.failed) console.log(`[urgent] ${today} ${hour}:00: ${u.sent} sent, ${u.failed} failed`);
	}
	const [m, t, l] = await Promise.all([sendMeetingReminders(env, now), runTimedTaskReminders(env, now), sendDueScheduled(env, now)]);
	if (m.sent || m.failed) console.log(`[meetings] ${now.toISOString()}: ${m.sent} sent, ${m.failed} failed`);
	if (t.sent || t.failed) console.log(`[timed] ${now.toISOString()}: ${t.sent} sent, ${t.failed} failed`);
	if (l.sent || l.failed) console.log(`[inbox] ${now.toISOString()}: ${l.sent} scheduled sent, ${l.failed} failed`);
}

export async function notifyAssigned(env: Env, assigner: { id: number; name: string }, taskIds: number[]) {
	if (!taskIds.length) return 0;
	const today = todayIn(env.TIMEZONE);
	const rows = await all<TaskRow & { assignee_active: number }>(env.DB, `${TASK_WITH_ACTIVE} WHERE t.id IN (${taskIds.map(() => '?').join(',')}) ORDER BY t.due_date`, ...taskIds);
	const byPerson = new Map<number, (TaskRow & { assignee_active: number })[]>();
	for (const t of rows) if (t.assignee_active && hasReminder(t.reminders, 'assigned')) (byPerson.get(t.assignee_id) ?? byPerson.set(t.assignee_id, []).get(t.assignee_id)!).push(t);
	let sent = 0;
	for (const list of byPerson.values()) {
		const items = await Promise.all(list.map((t) => emailTask(env, t, { withDone: true })));
		const res = await sendMail(env, { to: { name: list[0].assignee_name, email: list[0].assignee_email }, kind: 'assigned', ...assignedEmail(list[0].assignee_name, list[0].assignee_id === assigner.id ? null : assigner.name, items, today, env.APP_URL) });
		if (res.ok) sent++;
		await env.DB.batch(list.map((t) => logTask(env.DB, t.id, null, 'notified', res.ok ? `Assignment emailed to ${t.assignee_name}` : `Assignment email failed: ${res.error}`)));
	}
	return sent;
}

export async function notifyBoardAssignedMany(env: Env, assigner: { id: number; name: string }, tasks: Pick<BoardTask, 'id' | 'title' | 'due_date' | 'team_name'>[], before: Set<number> = new Set()) {
	if (!tasks.length) return 0;
	const people = await all<Pick<Member, 'id' | 'name' | 'email'>>(env.DB, 'SELECT DISTINCT m.id, m.name, m.email FROM board_task_recipients r JOIN members m ON m.id = r.member_id WHERE r.task_id = ? AND m.active = 1', tasks[0].id);
	const sender = env.MAIL_FROM.trim().toLowerCase();
	const to = people.filter((m) => m.id !== assigner.id && !before.has(m.id) && m.email.trim().toLowerCase() !== sender);
	if (!to.length) return 0;
	const items: EmailTask[] = tasks.map((task) => ({ id: task.id, title: task.title, due_date: task.due_date, team_name: task.team_name, meeting_title: null, url: env.APP_URL + boardTaskHref(task.id) }));
	const one = to.length === 1;
	const target = one ? { to: { name: to[0].name, email: to[0].email } } : { bcc: to.map((m) => ({ name: m.name, email: m.email })) };
	const res = await sendMail(env, { ...target, kind: 'assigned', ...assignedEmail(one ? to[0].name : 'everyone', assigner.name, items, todayIn(env.TIMEZONE), env.APP_URL) });
	return res.ok ? to.length : 0;
}

export const notifyBoardAssigned = (env: Env, assigner: { id: number; name: string }, task: Pick<BoardTask, 'id' | 'title' | 'due_date' | 'team_name'>, before: Set<number> = new Set()) =>
	notifyBoardAssignedMany(env, assigner, [task], before);

export async function notifyDueChanged(env: Env, changer: { id: number; name: string }, taskIds: number[], oldDue: Map<number, { date: string; time: string }>) {
	if (!taskIds.length) return 0;
	const today = todayIn(env.TIMEZONE);
	const rows = await all<TaskRow & { assignee_active: number }>(env.DB, `${TASK_WITH_ACTIVE} WHERE t.id IN (${taskIds.map(() => '?').join(',')})`, ...taskIds);
	let sent = 0;
	for (const t of rows) {
		if (!t.assignee_active || t.assignee_id === changer.id || t.status !== 'open') continue;
		const old = oldDue.get(t.id) ?? { date: t.due_date, time: t.due_time };
		const res = await sendMail(env, { to: { name: t.assignee_name, email: t.assignee_email }, kind: 'due-changed', ...dueChangedEmail(t.assignee_name, changer.name, await emailTask(env, t, { withDone: true }), old, today, env.APP_URL) });
		if (res.ok) sent++;
		await logTask(env.DB, t.id, null, 'notified', res.ok ? `New due ${old.date === t.due_date ? 'time' : 'date'} emailed to ${t.assignee_name}` : `Due date email failed: ${res.error}`).run();
	}
	return sent;
}

export async function notifyTaskEnded(env: Env, changer: { id: number; name: string }, tasks: TaskRow[], how: 'dropped' | 'removed') {
	const today = todayIn(env.TIMEZONE);
	let sent = 0;
	for (const t of tasks) {
		if (t.assignee_id === changer.id || t.status !== 'open') continue;
		const line = how === 'dropped' ? `${changer.name} dropped this task, so it’s not happening and its reminders have stopped.` : `${changer.name} took you off this task. You won’t get more reminders for it.`;
		const res = await sendMail(env, { to: { name: t.assignee_name, email: t.assignee_email }, kind: `task-${how}`, ...taskNoticeEmail(t.assignee_name, how === 'dropped' ? `Dropped: ${t.title}` : `You’re off: ${t.title}`, line, await emailTask(env, t), today, env.APP_URL, how === 'dropped') });
		if (res.ok) sent++;
		if (how === 'dropped') await logTask(env.DB, t.id, null, 'notified', res.ok ? `Drop emailed to ${t.assignee_name}` : `Drop email failed: ${res.error}`).run();
	}
	return sent;
}

export async function remindTask(env: Env, sender: { id: number; name: string }, task: TaskRow, message: string) {
	const copies = await all<TaskRow & { assignee_active: number }>(env.DB, `${TASK_WITH_ACTIVE} WHERE ${task.group_id ? 't.group_id = ?' : 't.id = ?'} ORDER BY a.name COLLATE NOCASE`, task.group_id ?? task.id);
	const senderEmail = env.MAIL_FROM.trim().toLowerCase();
	const to = copies.filter((t) => t.assignee_active && t.status === 'open' && t.assignee_id !== sender.id && t.assignee_email.trim().toLowerCase() !== senderEmail);
	if (!to.length) return { sent: 0, error: '' };
	const one = to.length === 1, item = await emailTask(env, to[0], { withDone: one });
	if (!one) item.url += '?mine=1';
	const target = one ? { to: { name: to[0].assignee_name, email: to[0].assignee_email } } : { bcc: to.map((t) => ({ name: t.assignee_name, email: t.assignee_email })) };
	const res = await sendMail(env, { ...target, kind: 'task-reminder', ...taskReminderEmail(one ? to[0].assignee_name : 'everyone', sender.name, message, item, todayIn(env.TIMEZONE), env.APP_URL) });
	const names = andList(to.map((t) => t.assignee_name)), logIds = [...new Set([...to.map((t) => t.id), task.id])];
	await env.DB.batch(res.ok ? [...logIds.flatMap((id) => [logTask(env.DB, id, sender.id, 'reminded', message), logTask(env.DB, id, null, 'notified', `Reminder emailed to ${names}`)]), ...to.map((t) => env.DB.prepare('UPDATE tasks SET reminders_sent = reminders_sent + 1 WHERE id = ?').bind(t.id))] : logIds.map((id) => logTask(env.DB, id, null, 'notified', `Reminder email to ${names} failed: ${res.error}`)));
	return { sent: res.ok ? to.length : 0, error: res.ok ? '' : (res.error ?? 'failed') };
}

export const announceCanceled = (env: Env, m: MeetingRow, people: Member[], later: string[], why: { reason: string; by: string }) =>
	people.length ? sendMeetingMail(env, people, 'meeting-canceled', canceledEmail(emailMeeting(m), todayIn(env.TIMEZONE), env.APP_URL, later, why)) : Promise.resolve({ sent: 0, error: '' });

export async function notifyHost(env: Env, m: MeetingRow, setBy: number, before: (number | null)[] = []) {
	const hosts = [m.host_id, m.cohost_id].filter((x): x is number => !!x);
	for (const hostId of hosts) {
		if (hostId === setBy || before.includes(hostId)) continue;
		const host = await first<Member>(env.DB, 'SELECT * FROM members WHERE id = ?1 AND active = 1 AND (?2 = 0 OR id IN (SELECT member_id FROM all_lead_attendees))', hostId, m.all_leads);
		if (!host) continue;
		const otherId = hosts.find((x) => x !== hostId);
		const cohost = otherId ? (await first<Pick<Member, 'name'>>(env.DB, 'SELECT name FROM members WHERE id = ?', otherId))?.name : undefined;
		await sendMeetingMail(env, [host], 'meeting-host', meetingEmail(host.name, emailMeeting(m), todayIn(env.TIMEZONE), env.APP_URL, { hosting: true, cohost }));
	}
}

export async function notifyTeamAdded(env: Env, by: { id: number; name: string }, teamId: number, memberId: number) {
	if (memberId === by.id) return;
	const [member, team] = await Promise.all([
		first<Member & { signed_in: number }>(env.DB, 'SELECT *, EXISTS (SELECT 1 FROM sessions s WHERE s.member_id = members.id) AS signed_in FROM members WHERE id = ? AND active = 1', memberId),
		first<Pick<Team, 'id' | 'name'>>(env.DB, 'SELECT id, name FROM teams WHERE id = ? AND archived = 0', teamId)
	]);
	if (!member || !team) return;
	const today = todayIn(env.TIMEZONE);
	const meetings = await all<MeetingRow>(env.DB, `${MEETING_SELECT} WHERE m.date >= ?1 AND m.id IN (SELECT meeting_id FROM meeting_teams WHERE team_id = ?2) AND EXISTS (SELECT 1 FROM members mb WHERE mb.id = ?3 AND ${MEETING_EXPECTED.replace(/\?1/g, 'm.id')}) ORDER BY m.date, m.time`, today, teamId, memberId);
	await sendMail(env, { to: { name: member.name, email: member.email }, kind: 'team-added', ...teamAddedEmail(member, team, by.name, meetings.map(emailMeeting), today, env.APP_URL, !member.signed_in) });
}
