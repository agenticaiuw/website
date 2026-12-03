import { error } from '@sveltejs/kit';
import { backlinksFor } from '$lib/server/backlinks';
import { boardTask } from '$lib/server/board';
import { canAssignOnBoard, seen } from '$lib/server/board-tasks';
import { todayIn } from '$lib/dates';
import { all, roster } from '$lib/server/db';
import { teamRoster, teamSubteams } from '$lib/server/teams';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals: { env, viewer: v } }) => {
	const db = env.DB;
	const task = await boardTask(db, v.id, params.id);
	if (!seen(v, task)) error(404, 'Not found');
	const manager = canAssignOnBoard(v, task.team_id);
	const [activity, members, subteams, people, groups] = await Promise.all([
		all<{ member_id: number; name: string; kind: string; body: string; created_at: string }>(
			db,
			`SELECT a.member_id, m.name, a.kind, a.body, a.created_at
		 FROM board_task_activity a JOIN members m ON m.id = a.member_id WHERE a.task_id = ? ORDER BY a.id`,
			task.id
		),
		manager ? teamRoster(db, task.team_id) : undefined,
		manager ? teamSubteams(db, task.team_id) : undefined,
		all<{ id: number; name: string }>(
			db,
			'SELECT m.id, m.name FROM board_task_people p JOIN members m ON m.id = p.member_id WHERE p.task_id = ? ORDER BY m.name COLLATE NOCASE',
			task.id
		),
		all<{ id: number; name: string }>(
			db,
			'SELECT s.id, s.name FROM board_task_subteams g JOIN subteams s ON s.id = g.subteam_id WHERE g.task_id = ? ORDER BY s.name COLLATE NOCASE',
			task.id
		)
	]);
	return {
		title: task.title,
		active: 'tasks' as const,
		today: todayIn(env.TIMEZONE),
		timeZone: env.TIMEZONE,
		task,
		manager,
		activity,
		members: members && roster(members),
		subteams: subteams?.filter((s) => !s.archived).map(({ id, name }) => ({ id, name })),
		assignedPeople: new Set(people.map((p) => p.id)),
		assignedSubteams: new Set(groups.map((g) => g.id)),
		assignedPeopleList: people,
		assignedSubteamsList: groups,
		backlinks: await backlinksFor(db, v, `/board-tasks/${task.id}`)
	};
};
