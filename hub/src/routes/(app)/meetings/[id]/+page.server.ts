import { error, redirect } from '@sveltejs/kit';
import { addDays, daysBetween, formatDate, isDate, todayIn } from '$lib/dates';
import { backlinksFor } from '$lib/server/backlinks';
import { boardTasks } from '$lib/server/board';
import { meetingTeams, requestsWrittenUpdates } from '$lib/meeting-teams';
import { canEditMeeting, canRunBusiness, canTakeAttendance, isExec } from '$lib/perm';
import { activeMembers, all, meetingById, nowIso, roster, TASK_SELECT } from '$lib/server/db';
import { readForm, str } from '$lib/server/form';
import { canEdit as canEditKb, pagesFor as kbPagesFor } from '$lib/server/knowledge';
import { mayCheckIn, meetingTiming } from '$lib/server/meeting-content';
import { loadMeeting } from '$lib/server/meeting-access';
import { getMeetingLiveSnapshot } from '$lib/server/meeting-live';
import { decisionsFromMeeting, meetingDecisionBlocks } from '$lib/server/decisions';
import {
	attendanceHistory,
	cadence,
	formForMeeting,
	invitesAndSkips,
	LATER_IN_SERIES,
	laterInSeries,
	meetingContent,
	readMeeting,
	repeatDates,
	rosterFor,
	runnerFor,
	setTeams,
	setWho,
	summaryRevisions
} from '$lib/server/meetings';
import { announceMeeting, meetingPeople, notifyHost } from '$lib/server/reminders';
import { MEETING_SOON_HOURS, reminderTimes, remindKey } from '$lib/server/schedule';
import { rebuildWebsiteQuietly } from '$lib/server/website';
import type { Member, TaskRow } from '$lib/types';
import type { Actions, PageServerLoad } from './$types';

const VIEWS = ['meeting', 'attendance', 'library'] as const;
type MeetingView = (typeof VIEWS)[number];

type PastSeriesMeeting = { id: number; title: string; date: string; agenda: string; notes: string };

async function loadPastSeries(db: D1Database, m: { id: number; series_id: string | null; date: string }): Promise<PastSeriesMeeting[]> {
	if (!m.series_id) return [];
	const rows = await all<PastSeriesMeeting>(
		db,
		`SELECT id, title, date, agenda, notes FROM meetings
		 WHERE series_id = ?1 AND (date < ?2 OR (date = ?2 AND id < ?3))
		 ORDER BY date DESC, id DESC LIMIT 30`,
		m.series_id,
		m.date,
		m.id
	);
	if (!rows.length) return [];
	const ids = rows.map((r) => r.id);
	const placeholders = ids.map(() => '?').join(',');
	const [legacyAgenda, legacySummary] = await Promise.all([
		all<{ meeting_id: number; title: string; duration_minutes: number; body: string | null }>(
			db,
			`SELECT a.meeting_id, a.title, a.duration_minutes, n.body
			 FROM meeting_agenda a
			 LEFT JOIN meeting_speaker_notes n ON n.agenda_id = a.id
			 WHERE a.meeting_id IN (${placeholders}) AND a.removed = 0
			 ORDER BY a.position, a.id`,
			...ids
		).catch(() => []),
		all<{ meeting_id: number; entry_id: string; body: string }>(
			db,
			`SELECT r.meeting_id, r.entry_id, r.body
			 FROM meeting_summary_revisions r
			 WHERE r.meeting_id IN (${placeholders})
			   AND r.version = (SELECT MAX(r2.version) FROM meeting_summary_revisions r2 WHERE r2.entry_id = r.entry_id)
			 ORDER BY r.id`,
			...ids
		).catch(() => [])
	]);
	return rows.map((r) => {
		const agendaParts: string[] = [];
		if (r.agenda.trim()) agendaParts.push(r.agenda.trim());
		const items = legacyAgenda.filter((a) => a.meeting_id === r.id);
		if (items.length) {
			agendaParts.push(
				items
					.map((a) => {
						const dur = a.duration_minutes > 0 ? ` (~${a.duration_minutes} min)` : '';
						const note = a.body?.trim() ? `\n  - ${a.body.trim().replace(/\n/g, '\n  ')}` : '';
						return `- **${a.title}**${dur}${note}`;
					})
					.join('\n')
			);
		}
		const notesParts: string[] = [];
		if (r.notes.trim()) notesParts.push(r.notes.trim());
		for (const s of legacySummary.filter((x) => x.meeting_id === r.id)) {
			if (s.body.trim()) notesParts.push(s.body.trim());
		}
		return {
			id: r.id,
			title: r.title,
			date: r.date,
			agenda: agendaParts.join('\n\n'),
			notes: notesParts.join('\n\n')
		};
	});
}

export const load: PageServerLoad = async ({ params, url, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const db = env.DB;
	const zone = env.TIMEZONE;
	const today = todayIn(zone);
	const editable = canEditMeeting(v, m);
	const canManageLive = editable || v.id === m.host_id || v.id === m.cohost_id || v.leadOf.size > 0;
	const [rosterRows, actions, people, toRemind, content, attendance, summary, series, updates, pastSeries, checklist, decisions, readableKb, callPresence, liveState, ratifiedDecisions, decisionsById] = await Promise.all([
		rosterFor(db, m),
		all<TaskRow>(db, `${TASK_SELECT} WHERE t.meeting_id = ? ORDER BY t.status = 'open' DESC, t.due_date, a.name`, m.id),
		editable ? activeMembers(db) : Promise.resolve([] as Member[]),
		editable && m.date >= today ? meetingPeople(db, m) : Promise.resolve([] as Member[]),
		meetingContent(db, m.id),
		attendanceHistory(db, m, v),
		summaryRevisions(db, m.id),
		editable ? laterInSeries(db, m) : Promise.resolve([]),
		all<{ member_id: number; name: string; body: string; updated_at: string }>(
			db,
			'SELECT u.member_id, mb.name, u.body, u.updated_at FROM meeting_updates u JOIN members mb ON mb.id = u.member_id WHERE u.meeting_id = ? ORDER BY u.updated_at',
			m.id
		),
		loadPastSeries(db, m),
		all<{ id: number; title: string; done: number }>(
			db,
			'SELECT id, title, done FROM meeting_checklist WHERE meeting_id = ? ORDER BY sort, id',
			m.id
		).catch(() => []),
		// What's still to decide comes first, then what was decided, each in the order it was written down.
		all<{ id: number; question: string; summary: string; kb_slug: string; kb_title: string; created_at: string }>(
			db,
			"SELECT id, question, summary, kb_slug, kb_title, created_at FROM meeting_decisions WHERE meeting_id = ? ORDER BY summary != '', id",
			m.id
		).catch(() => []),
		kbPagesFor(db, v).catch(() => []),
		env.MEETING_ROOMS
			? env.MEETING_ROOMS.get(env.MEETING_ROOMS.idFromName(`meeting-${m.id}`))
					.fetch(`https://meeting-room/meeting-${m.id}/presence`)
					.then((r) => (r.ok ? (r.json() as Promise<{ count: number; peers: Array<{ peerId: string; memberId: number; name: string; mic: boolean; cam: boolean; screen: boolean; hand: boolean }> }>) : { count: 0, peers: [] }))
					.catch(() => ({ count: 0, peers: [] }))
			: Promise.resolve({ count: 0, peers: [] }),
		getMeetingLiveSnapshot(db, m.id, v.id, canManageLive),
		decisionsFromMeeting(db, v, m.id),
		meetingDecisionBlocks(db, v, m.id, m.agenda)
	]);
	const kbPages = await Promise.all(
		readableKb.map(async (p) => ({
			slug: p.slug,
			title: p.title,
			area: p.area,
			editable: await canEditKb(db, v, p)
		}))
	);
	// Its two reminders (a day before, an hour before): which are still to come, and whether one went out.
	const remindAt = reminderTimes(m, MEETING_SOON_HOURS, zone);
	const remindKeyNow = remindKey(m);
	const remindAhead = [m.reminded_day_for !== remindKeyNow && remindAt.day, m.reminded_soon_for !== remindKeyNow && remindAt.soon].filter(
		(t): t is number => typeof t === 'number' && t > Date.now()
	);
	const roster_ = rosterRows.map(({ id, name, email, status, self_report }) => ({ id, name, email, status, self_report }));
	const timing = meetingTiming(m, zone);
	const view = url.searchParams.get('view') as MeetingView | null;
	const requestsUpdates = requestsWrittenUpdates(m);
	const myAttendance = roster_.find((r) => r.id === v.id);
	const teamIds = meetingTeams(m).map((t) => t.id);
	const unassignedTasks = (
		await Promise.all(teamIds.map((tid) => boardTasks(db, v.id, { team: tid }).catch(() => [])))
	)
		.flat()
		.filter((b) => !b.is_assigned && (b.status === 'open' || b.status === 'in_progress'))
		.sort((a, b) => a.due_date.localeCompare(b.due_date));
	return {
		title: m.title,
		active: 'meetings' as const,
		m,
		today,
		zone,
		appUrl: env.APP_URL,
		editable,
		canTakeAttendance: canTakeAttendance(v, m),
		roster: roster_,
		actions,
		unassignedTasks,
		people: roster(people),
		others: m.all_leads ? [] : roster(people.filter((p) => !roster_.some((r) => r.id === p.id))),
		toRemind: toRemind.length,
		reminded: m.reminded_day_for === remindKeyNow || m.reminded_soon_for === remindKeyNow,
		remindAhead,
		content,
		pastSeries,
		checklist,
		decisions,
		kbPages,
		callPeers: callPresence.peers,
		liveState: { ...liveState, decisionsById },
		ratifiedDecisions,
		autoJoin: url.searchParams.get('join') === '1',
		attendance: {
			history: attendance.history.map(({ id, title, date }) => ({ id, title, date })),
			rows: attendance.rows,
			expected: attendance.expected,
			kind: m.kind,
			// Columns for meetings that haven't started yet don't count anyone as absent.
			started: attendance.history.filter((h) => meetingTiming(h, zone).started).map((h) => h.id)
		},
		summary,
		updates,
		requestsUpdates,
		backlinks: await backlinksFor(db, v, `/meetings/${m.id}`, m.id),
		// Everyone expected (except the host/co-host, who writes the agenda) who hasn't written an update yet.
		noUpdate:
			requestsUpdates && m.kind === 'meeting'
				? roster_.filter((r) => r.id !== m.host_id && r.id !== m.cohost_id && !updates.some((u) => u.member_id === r.id)).map((r) => r.name)
				: [],
		mayUpdate: requestsUpdates && !timing.ended && !!myAttendance && v.id !== m.host_id && v.id !== m.cohost_id,
		seriesLeft: series.length,
		started: timing.started,
		ended: timing.ended,
		selectedView: (view && VIEWS.includes(view) ? view : 'meeting') as MeetingView,
		defaultDue: addDays(m.date > today ? m.date : today, 7),
		canCheckIn: mayCheckIn(m, zone, myAttendance),
		myStatus: myAttendance?.status ?? null
	};
};

export const actions: Actions = {
	// Saves the meeting, and the rest of its series when "this and later" is picked.
	default: async ({ params, request, locals: { env, viewer: v } }) => {
		const existing = await loadMeeting(env, v, params.id);
		if (!existing || !canEditMeeting(v, existing)) error(404, 'Not found');
		const form = await readForm(request);
		const m = readMeeting(form);
		// The agenda and notes are written on the meeting's page, not in this form. Whatever the form
		// didn't send stays as it is, so saving a new time never overwrites what someone typed there.
		if (form.agenda === undefined) m.agenda = existing.agenda;
		if (form.notes === undefined) m.notes = existing.notes;
		if (form.doc_url === undefined) m.docUrl = existing.doc_url;
		if (m.allLeads || m.kind === 'event') m.teamIds = [await runnerFor(env.DB, v, existing)].filter((t) => t !== null);
		// The main team stays the same while it's still picked.
		const teamId = m.teamIds.includes(existing.team_id) ? existing.team_id : m.teamIds[0];
		const edit = `/meetings/${existing.id}/edit?error=`;
		if (!m.title) redirect(303, edit + 'missing');
		if (!teamId) redirect(303, edit + 'team');
		if (!isDate(m.date)) redirect(303, edit + 'date');
		if (m.badTime) redirect(303, edit + 'time');
		// A new date or time for an upcoming meeting needs a reason, which goes in the email.
		const retimed = m.date !== existing.date || m.time !== existing.time || m.endTime !== existing.end_time;
		const reason = str(form.reason, 300);
		if (retimed && existing.date >= todayIn(env.TIMEZONE) && !reason) redirect(303, edit + 'reason-change');
		// Leads can add only teams they lead; teams already on it can stay.
		const before = new Set(meetingTeams(existing).map((t) => t.id));
		if (!isExec(v) && m.teamIds.some((t) => !before.has(t) && !v.leadOf.has(t))) redirect(303, edit + 'forbidden');
		const db = env.DB;
		const now = nowIso();
		const who = await invitesAndSkips(db, m, m.teamIds);
		const wasOn = new Set((await meetingPeople(db, existing)).map((p) => p.id));
		const canPub = canRunBusiness(v);
		const pub = canPub ? Number(m.publishWebsite) : Number(existing.publish_website ?? 0);
		const pubSummary = canPub ? (m.publishWebsite ? m.publicSummary : existing.public_summary ?? '') : existing.public_summary ?? '';
		const stmts = [
			db
				.prepare('UPDATE meetings SET kind = ?, team_id = ?, title = ?, date = ?, time = ?, end_time = ?, location = ?, doc_url = ?, agenda = ?, notes = ?, host_id = ?, cohost_id = ?, all_leads = ?, publish_website = ?, public_summary = ?, updated_at = ? WHERE id = ?')
				.bind(m.kind, teamId, m.title, m.date, m.time, m.endTime, m.location, m.docUrl, m.agenda, m.notes, m.host, m.cohost, Number(m.allLeads), pub, pubSummary, now, existing.id),
			...setTeams(db, m.teamIds, '?1', existing.id),
			...setWho(db, who, '?1', existing.id)
		];
		// "This and later" (or a one-off that now repeats): the later dates follow this one's new date,
		// cadence and end. Existing later meetings keep their pages, agendas and notes and are re-dated in
		// order; extra dates get new meetings, and ones past the new end are deleted.
		const later = await laterInSeries(db, existing);
		const every = Number(str(form.repeat));
		const scope = later.length ? str(form.series) === '1' : every > 0;
		let dates: string[] = [];
		if (scope) {
			let until = str(form.until);
			// An untouched end date moves with the meeting, so moving Thursdays to Sundays keeps them all.
			if (until && until === str(form.until_was)) until = addDays(until, daysBetween(existing.date, m.date));
			if (!isDate(until) || until < m.date) redirect(303, edit + 'until');
			dates = repeatDates(m.date, every || cadence(existing.date, later), until).slice(1);
			const seriesId = existing.series_id ?? existing.id;
			if (!existing.series_id) stmts.push(db.prepare('UPDATE meetings SET series_id = ?1 WHERE id = ?1').bind(existing.id));
			const update = db.prepare('UPDATE meetings SET kind = ?, team_id = ?, title = ?, date = ?, time = ?, end_time = ?, location = ?, doc_url = ?, host_id = ?, cohost_id = ?, all_leads = ?, publish_website = ?, public_summary = ?, updated_at = ? WHERE id = ?');
			later.forEach((o, i) => {
				if (i < dates.length) stmts.push(update.bind(m.kind, teamId, m.title, dates[i], m.time, m.endTime, m.location, m.docUrl, m.host, m.cohost, Number(m.allLeads), pub, pubSummary, now, o.id));
				else stmts.push(db.prepare('DELETE FROM meetings WHERE id = ?').bind(o.id));
			});
			const insert = db.prepare('INSERT INTO meetings (team_id, kind, series_id, title, date, time, end_time, location, doc_url, agenda, notes, created_by, host_id, cohost_id, all_leads, publish_website, public_summary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
			for (const d of dates.slice(later.length)) stmts.push(insert.bind(teamId, m.kind, seriesId, m.title, d, m.time, m.endTime, m.location, m.docUrl, m.agenda, '', v.id, m.host, m.cohost, Number(m.allLeads), pub, pubSummary));
			// Teams and people for every later one, old and new, once they're all in place.
			await db.batch(stmts);
			stmts.length = 0;
			const rest = [`SELECT id ${LATER_IN_SERIES}`, seriesId, m.date, teamId] as const;
			stmts.push(...setTeams(db, m.teamIds, ...rest), ...setWho(db, who, ...rest));
		}
		if (stmts.length) await db.batch(stmts);
		if (pub || existing.publish_website) await rebuildWebsiteQuietly(env);
		const meeting = await meetingById(db, existing.id);
		if (meeting) await notifyHost(env, meeting, v.id, [existing.host_id, existing.cohost_id]);
		if (str(form.notify) !== '1' || !meeting) redirect(303, `/meetings/${existing.id}?ok=saved`);
		// A new date, time, place or series goes to everyone on it; otherwise only people just added hear about it.
		const changes = {
			date: m.date !== existing.date,
			time: m.time !== existing.time || m.endTime !== existing.end_time,
			place: m.location !== existing.location,
			repeating: scope && dates.length > 0 && !later.length,
			laterDates: scope && later.length > 0 && (dates.length !== later.length || dates.some((d, i) => d !== later[i].date))
		};
		const moved = changes.date || changes.time || changes.place || changes.repeating;
		const added = (await meetingPeople(db, meeting)).map((p) => p.id).filter((p) => !wasOn.has(p));
		const today = todayIn(env.TIMEZONE);
		const repeats = scope && dates.length ? `It repeats every ${(every || cadence(existing.date, later)) === 14 ? '2 weeks' : 'week'} until ${formatDate(dates[dates.length - 1], today)}.` : undefined;
		const result =
			moved || changes.laterDates
				? await announceMeeting(env, meeting, { mode: 'changed', changes, repeats, why: reason ? { reason, by: v.name } : undefined })
				: added.length
					? await announceMeeting(env, meeting, { mode: 'added', repeats, only: added })
					: { sent: 0, error: '' };
		if (result.error) redirect(303, `/meetings/${existing.id}?error=unsent`);
		redirect(303, `/meetings/${existing.id}?ok=${result.sent ? 'saved-emailed' : 'saved'}`);
	}
};
