import { requestsWrittenUpdates } from '$lib/meeting-teams';
import { boardTasks } from '$lib/server/board';
import { addDays } from '$lib/dates';
import { all, first, groupStats, TASK_COUNT, MEETING_EXPECTED, MEETING_SELECT, MEETING_VISIBLE, TASK_SELECT, visible } from '$lib/server/db';
import { activeDecisionsForHome } from '$lib/server/decisions';
import { clubNow, notOver } from '$lib/server/meeting-content';
import { openCheckIns } from '$lib/server/meetings';
import { canAssign, isExec } from '$lib/perm';
import { foldDaily } from '$lib/tasks';
import type { MeetingRow, TaskRow } from '$lib/types';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals: { env, viewer: v } }) => {
	const db = env.DB;
	const { date: today, time: nowTime } = clubNow(env.TIMEZONE);

	const [mine, assignedByMe, boardAssignedByMe, upcoming, clubOverdue, shared, checkIns, recentDone, recentMeetings, activeDecisions] = await Promise.all([
		all<TaskRow>(db, `${TASK_SELECT} WHERE t.assignee_id = ? AND t.status = 'open' ORDER BY t.due_date, t.id`, v.id),
		canAssign(v)
			? all<TaskRow>(db, `${TASK_SELECT} WHERE t.assigned_by = ? AND t.assignee_id != ? AND t.status = 'open' ORDER BY t.due_date, t.id LIMIT 300`, v.id, v.id)
			: Promise.resolve([]),
		canAssign(v)
			? boardTasks(db, v.id, { createdBy: v.id, excludeAssignee: v.id, assignedOnly: true, status: 'open' })
			: Promise.resolve([]),
		// What hasn't ended yet. A repeating meeting shows once, at its next date that isn't over.
		all<MeetingRow>(
			db,
			`${MEETING_SELECT} WHERE ${visible(v, MEETING_VISIBLE)} AND ${notOver('m', '?2', '?3')}
			 AND (m.series_id IS NULL OR m.date = (SELECT MIN(x.date) FROM meetings x WHERE x.series_id = m.series_id AND ${notOver('x', '?2', '?3')}))
			 ORDER BY m.date, m.time LIMIT 5`,
			v.id,
			today,
			nowTime
		),
		isExec(v) ? first<{ n: number; people: number }>(db, `SELECT ${TASK_COUNT} AS n, COUNT(DISTINCT t.assignee_id) AS people FROM tasks t WHERE t.status = 'open' AND t.due_date < ?`, today) : Promise.resolve(null),
		boardTasks(db, v.id, { assignee: v.id, status: 'open' }),
		openCheckIns(db, v, env.TIMEZONE),
		all<TaskRow>(db, `${TASK_SELECT} WHERE t.assignee_id = ? AND t.status = 'done' ORDER BY t.completed_at DESC, t.updated_at DESC LIMIT 5`, v.id),
		all<MeetingRow>(
			db,
			`${MEETING_SELECT} WHERE ${visible(v, MEETING_VISIBLE)} AND NOT (${notOver('m', '?2', '?3')})
			 ORDER BY m.date DESC, m.time DESC LIMIT 5`,
			v.id,
			today,
			nowTime
		),
		activeDecisionsForHome(db, v, 6)
	]);

	// Meetings this week the viewer is expected at and hasn't written an update for.
	const updateMeetings = upcoming.filter((m) => requestsWrittenUpdates(m) && m.host_id !== v.id && m.cohost_id !== v.id);
	const updateDue = updateMeetings.length ? await all<{ id: number }>(
		db,
		`SELECT m.id FROM meetings m JOIN members mb ON mb.id = ?1 WHERE m.id IN (SELECT value FROM json_each(?4)) AND m.date BETWEEN ?2 AND ?3
		 AND ${MEETING_EXPECTED.replaceAll('?1', 'm.id')}
		 AND NOT EXISTS (SELECT 1 FROM meeting_updates u WHERE u.meeting_id = m.id AND u.member_id = ?1)`,
		v.id,
		today,
		addDays(today, 7),
		JSON.stringify(updateMeetings.map((m) => m.id))
	) : [];

	return {
		title: 'Home',
		updateDue: updateDue.map((r) => r.id),
		active: 'home' as const,
		today,
		weekOut: addDays(today, 7),
		mine: foldDaily(mine),
		assignedByMe,
		boardAssignedByMe,
		groups: await groupStats(db, assignedByMe),
		upcoming,
		clubOverdue,
		shared,
		checkIns,
		recentDone,
		recentMeetings,
		activeDecisions
	};
};
