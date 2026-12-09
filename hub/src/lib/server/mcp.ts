// Stateless MCP (Model Context Protocol) JSON-RPC 2.0 server for the Agentic AI UW Hub.
// Every call runs as an authenticated roster member (via Bearer session token) and enforces the
// exact same role and team permissions as the web app. Write tools either run directly or dispatch
// through the Hub's own SvelteKit route actions so every web UI action is 100% available via MCP & CLI.
import { agendaDocument } from '../agenda-doc.ts';
import { boardTaskHref, type BoardTask } from '../board.ts';
import { addDays, isDate, isTime, todayIn } from '../dates.ts';
import { computeVoteStats, normalizeScope } from '../decisions.ts';
import { canAssign, canCompleteTask, canRunBusiness, canSeeTask, isExec } from '../perm.ts';
import { DEFAULT_TASK_REMINDERS_STR } from '../task-reminders.ts';
import type { Env, MeetingRow, Member, RosterMember, Subteam, TaskRow, Team, Viewer } from '../types.ts';
import { all, first, logTask, MEETING_EXPECTED, MEETING_SELECT, meetingTeams, nowIso, run, TASK_SELECT, TASK_VISIBLE, visible } from './db.ts';
import {
	castDecisionVote,
	confirmDecision,
	createDecision,
	getDecisionById,
	listDecisionVotes,
	listVisibleDecisions,
	proposeOrApplyOverturn,
	retireOrVetoDecision
} from './decisions.ts';
import { recordEdit, snapshotOutreach } from './history.ts';
import { activeMemberEmails, addressList, recipientsOk, sendNewMessage, studentAudienceEmails, threadById, threadList, threadMessages } from './inbox.ts';
import { canRead, latestVersion } from './knowledge.ts';
import { ALL_LEADS_PATH, ALL_LEADS_SLUG, allLeadsRoster, onAllLeads } from './leads.ts';
import { addOutreach, bulkDeleteOutreach, bulkUpdateOutreach, isBulkField, listOutreach, outreachById, readOutreach } from './outreach.ts';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export type McpDispatch = (
	path: string,
	fields?: Record<string, string | number | boolean | (string | number)[] | null | undefined>
) => Promise<unknown>;

export type McpToolDef = {
	name: string;
	description: string;
	inputSchema: {
		type: 'object';
		properties: Record<string, unknown>;
		required?: string[];
	};
};

type ToolEntry = McpToolDef & {
	allow?: (v: Viewer) => boolean;
	run: (env: Env, v: Viewer, args: Record<string, unknown>, dispatch: McpDispatch) => Promise<unknown>;
};

const BOARD_PREFIX = 'board-';
const MY_MEETINGS = `${MEETING_SELECT}
	WHERE m.date BETWEEN ?2 AND ?3 AND (
		m.kind = 'event'
		OR EXISTS (SELECT 1 FROM members mb WHERE mb.id = ?1 AND ${MEETING_EXPECTED.replaceAll('?1', 'm.id')})
	)
	ORDER BY m.date, m.time, m.id`;

const taskJson = (t: TaskRow, appUrl: string) => ({
	id: String(t.id),
	board: false,
	title: t.title,
	details: t.details,
	due_date: t.due_date,
	due_time: t.due_time,
	status: t.status,
	completed_at: t.completed_at,
	urgent: !!t.urgent,
	team: t.team_name,
	team_id: t.team_id,
	meeting: t.meeting_title,
	assignee: t.assignee_name,
	assignee_id: t.assignee_id,
	assigned_by: t.assigner_name,
	url: `${appUrl}/tasks/${t.id}`
});

const boardJson = (b: Pick<BoardTask, 'id' | 'title' | 'details' | 'due_date' | 'status' | 'team_name'>, appUrl: string) => ({
	id: BOARD_PREFIX + b.id,
	board: true,
	title: b.title,
	details: b.details,
	due_date: b.due_date,
	due_time: '',
	status: b.status,
	completed_at: null,
	urgent: false,
	team: b.team_name,
	meeting: null,
	assigned_by: null,
	url: appUrl + boardTaskHref(b.id)
});

const meetingJson = (m: MeetingRow, appUrl: string) => ({
	id: m.id,
	kind: m.kind,
	title: m.title,
	date: m.date,
	time: m.time,
	end_time: m.end_time,
	location: m.location,
	doc_url: m.doc_url,
	agenda: m.agenda,
	teams: meetingTeams(m).map((t) => t.name),
	host: m.host_name ?? null,
	url: `${appUrl}/meetings/${m.id}`
});

const s = (v: unknown, max = 5000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const n = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null);
const numList = (v: unknown): number[] => {
	if (!Array.isArray(v)) return [];
	const out: number[] = [];
	const seen = new Set<number>();
	for (const x of v) {
		const id = n(x);
		if (id && id > 0 && !seen.has(id)) {
			seen.add(id);
			out.push(id);
		}
	}
	return out;
};
const strRecord = (v: unknown): Record<string, string | number | boolean | (string | number)[]> => {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
	const out: Record<string, string | number | boolean | (string | number)[]> = {};
	for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
		if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') out[k] = val;
		else if (Array.isArray(val)) out[k] = val.filter((x): x is string | number => typeof x === 'string' || typeof x === 'number');
	}
	return out;
};

const TOOLS: ToolEntry[] = [
	// ---------- Profile & Availability ----------
	{
		name: 'me',
		description: 'Get the authenticated Hub member profile, role, teams, weekly availability, and open task count.',
		inputSchema: { type: 'object', properties: {} },
		run: async (env, v) => {
			const teams = await all<Pick<Team, 'id' | 'name' | 'kind'>>(
				env.DB,
				`SELECT DISTINCT t.id, t.name, t.kind FROM teams t
				 LEFT JOIN team_members tm ON tm.team_id = t.id AND tm.member_id = ?1
				 WHERE t.archived = 0 AND (tm.member_id IS NOT NULL OR (?2 = 1 AND t.kind = 'exec'))
				 ORDER BY CASE WHEN t.kind = 'exec' THEN 0 ELSE 1 END, t.name COLLATE NOCASE`,
				v.id,
				isExec(v) ? 1 : 0
			);
			const open = await first<{ n: number }>(env.DB, "SELECT COUNT(*) AS n FROM tasks WHERE assignee_id = ? AND status = 'open'", v.id);
			return {
				id: v.id,
				name: v.name,
				email: v.email,
				role: v.role,
				title: v.title,
				available_hours: v.available_hours ?? null,
				business: v.business,
				teams,
				open_tasks: open?.n ?? 0,
				hub_url: env.APP_URL
			};
		}
	},
	{
		name: 'set_availability',
		description: 'Set your weekly available hours (0-168, or empty string to clear).',
		inputSchema: {
			type: 'object',
			properties: {
				hours: { type: 'string', description: 'Hours per week (e.g. "6") or "" to clear' }
			},
			required: ['hours']
		},
		run: async (_env, _v, args, dispatch) => dispatch('/availability', { hours: s(args.hours, 20) })
	},

	// ---------- Tasks ----------
	{
		name: 'list_tasks',
		description: 'List Hub tasks visible to you. Defaults to your open tasks (including shared team-board tasks).',
		inputSchema: {
			type: 'object',
			properties: {
				scope: { type: 'string', enum: ['mine', 'all'], description: 'mine (default) or all visible tasks' },
				status: { type: 'string', enum: ['open', 'done', 'dropped', 'all'], description: 'Filter by task status (default: open)' },
				team_id: { type: 'integer', description: 'Optional team ID filter' },
				q: { type: 'string', description: 'Optional text search on title or details' },
				limit: { type: 'integer', description: 'Max tasks to return (1-200, default 50)' }
			}
		},
		run: async (env, v, args) => {
			const scope = args.scope === 'all' ? 'all' : 'mine';
			const status = args.status === 'done' || args.status === 'dropped' || args.status === 'all' ? args.status : 'open';
			const teamId = n(args.team_id);
			const q = s(args.q, 200).toLowerCase();
			const limit = Math.min(200, Math.max(1, n(args.limit) ?? 50));

			const where: string[] = [visible(v, TASK_VISIBLE)];
			const params: unknown[] = [v.id];
			if (scope === 'mine') where.push('t.assignee_id = ?1');
			if (status !== 'all') {
				params.push(status);
				where.push(`t.status = ?${params.length}`);
			}
			if (teamId) {
				params.push(teamId);
				where.push(`t.team_id = ?${params.length}`);
			}
			if (q) {
				params.push(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
				where.push(`lower(t.title || ' ' || t.details) LIKE ?${params.length} ESCAPE '\\'`);
			}
			params.push(limit);
			const rows = await all<TaskRow>(
				env.DB,
				`${TASK_SELECT} WHERE ${where.join(' AND ')} ORDER BY t.due_date, t.id LIMIT ?${params.length}`,
				...params
			);
			const tasks = rows.map((t) => taskJson(t, env.APP_URL));

			if (scope === 'mine' && (status === 'open' || status === 'all')) {
				const shared = await all<Pick<BoardTask, 'id' | 'title' | 'details' | 'due_date' | 'status' | 'team_name'>>(
					env.DB,
					`SELECT b.id, b.title, b.details, b.due_date, b.status, t.name AS team_name
					 FROM board_tasks b JOIN teams t ON t.id = b.team_id
					 WHERE EXISTS (SELECT 1 FROM board_task_recipients r WHERE r.task_id = b.id AND r.member_id = ?1)
					   AND (?2 IS NULL OR b.team_id = ?2)
					 ORDER BY b.due_date, b.id`,
					v.id,
					teamId
				).catch(() => []);
				for (const b of shared) {
					if (status === 'open' && b.status === 'done') continue;
					if (q && !`${b.title} ${b.details}`.toLowerCase().includes(q)) continue;
					tasks.push(boardJson(b, env.APP_URL));
				}
			}
			return { count: tasks.length, tasks };
		}
	},
	{
		name: 'get_task',
		description: 'Get full details and activity/comment history for a task.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'integer', description: 'Task ID' } },
			required: ['id']
		},
		run: async (env, v, args) => {
			const taskId = n(args.id);
			if (!taskId) throw new Error('id is required.');
			const task = await first<TaskRow>(env.DB, `${TASK_SELECT} WHERE t.id = ?`, taskId);
			if (!task || !canSeeTask(v, task)) throw new Error('Task not found.');
			const events = await all<{ id: number; kind: string; body: string; actor: string | null; created_at: string }>(
				env.DB,
				`SELECT e.id, e.kind, e.body, m.name AS actor, e.created_at
				 FROM task_events e LEFT JOIN members m ON m.id = e.actor_id
				 WHERE e.task_id = ? ORDER BY e.id`,
				task.id
			);
			return { task: taskJson(task, env.APP_URL), events };
		}
	},
	{
		name: 'create_task',
		description: 'Create a new task on the Hub. Regular members can assign to themselves; execs and team leads can assign to others.',
		inputSchema: {
			type: 'object',
			properties: {
				title: { type: 'string', description: 'Task title (required)' },
				due_date: { type: 'string', description: 'Due date YYYY-MM-DD (required)' },
				due_time: { type: 'string', description: 'Optional due time HH:MM (24-hour club time)' },
				details: { type: 'string', description: 'Optional task details' },
				team_id: { type: 'integer', description: 'Optional team ID' },
				assignee_ids: { type: 'array', items: { type: 'integer' }, description: 'Member IDs to assign (defaults to you; exec/lead required for others)' },
				urgent: { type: 'boolean', description: 'Mark task urgent' }
			},
			required: ['title', 'due_date']
		},
		run: async (env, v, args) => {
			const title = s(args.title, 200);
			const due_date = s(args.due_date, 20);
			const due_time = s(args.due_time, 10);
			if (!title) throw new Error('title is required.');
			if (!isDate(due_date)) throw new Error('due_date must be YYYY-MM-DD.');
			if (due_time && !isTime(due_time)) throw new Error('due_time must be HH:MM.');
			const requested = numList(args.assignee_ids);
			const assignees = requested.length ? requested : [v.id];
			if (!canAssign(v) && assignees.some((id) => id !== v.id)) {
				throw new Error('Only execs and team leads can assign tasks to other people.');
			}
			const team_id = n(args.team_id);
			const details = s(args.details, 5000);
			const urgent = args.urgent ? 1 : 0;
			const ids: number[] = [];
			for (const assigneeId of assignees) {
				const res = await env.DB.prepare(
					`INSERT INTO tasks (title, details, assignee_id, assigned_by, team_id, due_date, due_time, urgent, reminders)
					 SELECT ?, ?, id, ?, ?, ?, ?, ?, ? FROM members WHERE id = ? AND active = 1`
				)
					.bind(title, details, v.id, team_id, due_date, due_time, urgent, DEFAULT_TASK_REMINDERS_STR, assigneeId)
					.run();
				if (!res.meta.changes) continue;
				const id = Number(res.meta.last_row_id);
				ids.push(id);
				await logTask(env.DB, id, v.id, 'created', 'Created via MCP').run();
			}
			if (!ids.length) throw new Error('Could not create task (check assignee_ids).');
			if (ids.length > 1) {
				await env.DB.prepare('UPDATE tasks SET group_id = ? WHERE id IN (SELECT value FROM json_each(?))').bind(ids[0], JSON.stringify(ids)).run();
			}
			return { created: ids.length, ids, urls: ids.map((id) => `${env.APP_URL}/tasks/${id}`) };
		}
	},
	{
		name: 'edit_task',
		description: 'Edit an existing task (title, details, due date/time, team, assignees, urgency, reminders).',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Task ID' },
				title: { type: 'string' },
				details: { type: 'string' },
				due_date: { type: 'string', description: 'YYYY-MM-DD' },
				due_time: { type: 'string', description: 'Optional HH:MM' },
				team_id: { type: 'integer' },
				assignee_ids: { type: 'array', items: { type: 'integer' } },
				urgent: { type: 'boolean' }
			},
			required: ['id', 'title', 'due_date', 'assignee_ids']
		},
		run: async (_env, _v, args, dispatch) => {
			const taskId = n(args.id);
			if (!taskId) throw new Error('id is required.');
			return dispatch(`/tasks/${taskId}`, {
				title: s(args.title, 200),
				details: s(args.details, 10_000),
				due_date: s(args.due_date, 20),
				due_time: s(args.due_time, 10),
				team: n(args.team_id) ?? '',
				assignee: numList(args.assignee_ids),
				urgent: args.urgent ? '1' : '0'
			});
		}
	},
	{
		name: 'update_task_status',
		description: 'Update the status of a task (open, done, dropped) or a team-board task (id starting with "board-", status open, in_progress, or done).',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'string', description: 'Task ID (e.g. "42" or "board-abc123")' },
				status: { type: 'string', enum: ['open', 'in_progress', 'done', 'dropped'] }
			},
			required: ['id', 'status']
		},
		run: async (env, v, args) => {
			const rawId = s(args.id, 100);
			const status = s(args.status, 20);
			if (!rawId) throw new Error('id is required.');

			if (rawId.startsWith(BOARD_PREFIX)) {
				if (status !== 'open' && status !== 'in_progress' && status !== 'done') {
					throw new Error('Board tasks support status: open, in_progress, or done.');
				}
				const boardId = rawId.slice(BOARD_PREFIX.length);
				const bt = await first<{ id: string; team_id: number }>(env.DB, 'SELECT id, team_id FROM board_tasks WHERE id = ?', boardId);
				if (!bt) throw new Error('Board task not found.');
				const onBoard = await first(env.DB, 'SELECT 1 FROM board_task_recipients WHERE task_id = ? AND member_id = ?', bt.id, v.id);
				if (!isExec(v) && !v.leadOf.has(bt.team_id) && !onBoard) throw new Error('You do not have permission to update this board task.');
				await run(env.DB, 'UPDATE board_tasks SET status = ?, updated_at = ? WHERE id = ?', status, nowIso(), bt.id);
				return { id: rawId, status, ok: true };
			}

			const taskId = n(rawId);
			if (!taskId) throw new Error('Invalid task id.');
			if (status !== 'open' && status !== 'done' && status !== 'dropped') {
				throw new Error('Tasks support status: open, done, or dropped.');
			}
			const task = await first<TaskRow>(env.DB, `${TASK_SELECT} WHERE t.id = ?`, taskId);
			if (!task) throw new Error('Task not found.');
			const allowed = status === 'dropped' ? canCompleteTask(v, task) || task.assigned_by === v.id : canCompleteTask(v, task);
			if (!allowed) throw new Error('You do not have permission to update this task.');

			const now = nowIso();
			const completedAt = status === 'done' ? now : null;
			await env.DB.batch([
				env.DB.prepare('UPDATE tasks SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?').bind(status, completedAt, now, task.id),
				logTask(env.DB, task.id, v.id, status === 'done' ? 'done' : status === 'dropped' ? 'dropped' : 'reopened', `Marked ${status} via MCP`)
			]);
			return { id: String(task.id), status, ok: true, url: `${env.APP_URL}/tasks/${task.id}` };
		}
	},
	{
		name: 'add_task_comment',
		description: 'Add a comment to a task you can view.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Task ID' },
				comment: { type: 'string', description: 'Comment text' }
			},
			required: ['id', 'comment']
		},
		run: async (env, v, args) => {
			const taskId = n(args.id);
			const comment = s(args.comment, 5000);
			if (!taskId || !comment) throw new Error('id and comment are required.');
			const task = await first<TaskRow>(env.DB, `${TASK_SELECT} WHERE t.id = ?`, taskId);
			if (!task || !canSeeTask(v, task)) throw new Error('Task not found.');
			await logTask(env.DB, task.id, v.id, 'comment', comment).run();
			return { ok: true, id: task.id, url: `${env.APP_URL}/tasks/${task.id}` };
		}
	},
	{
		name: 'remind_task',
		description: 'Email a manual reminder with your message to everyone who has not finished a task.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Task ID' },
				message: { type: 'string', description: 'Reminder message' }
			},
			required: ['id', 'message']
		},
		run: async (_env, _v, args, dispatch) => {
			const taskId = n(args.id);
			if (!taskId) throw new Error('id is required.');
			return dispatch(`/tasks/${taskId}/remind`, { message: s(args.message, 2000) });
		}
	},
	{
		name: 'remove_task_assignee',
		description: 'Remove an assignee copy from a shared task.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'integer', description: 'Task copy ID to remove' } },
			required: ['id']
		},
		run: async (_env, _v, args, dispatch) => {
			const taskId = n(args.id);
			if (!taskId) throw new Error('id is required.');
			return dispatch(`/tasks/${taskId}/remove`, {});
		}
	},

	// ---------- Team Board Tasks ----------
	{
		name: 'create_board_task',
		description: 'Create a shared task card on a team Kanban board.',
		inputSchema: {
			type: 'object',
			properties: {
				team_id: { type: 'integer', description: 'Team ID' },
				title: { type: 'string' },
				details: { type: 'string' },
				due_date: { type: 'string', description: 'YYYY-MM-DD' },
				status: { type: 'string', enum: ['open', 'in_progress', 'done'] },
				person_ids: { type: 'array', items: { type: 'integer' }, description: 'Member IDs responsible' },
				subteam_ids: { type: 'array', items: { type: 'integer' }, description: 'Subteam IDs responsible' }
			},
			required: ['team_id', 'title', 'due_date']
		},
		run: async (_env, _v, args, dispatch) => {
			const teamId = n(args.team_id);
			if (!teamId) throw new Error('team_id is required.');
			return dispatch(`/teams/${teamId}/board`, {
				title: s(args.title, 200),
				details: s(args.details, 5000),
				due_date: s(args.due_date, 20),
				status: s(args.status, 20) || 'open',
				person: numList(args.person_ids),
				subteam: numList(args.subteam_ids)
			});
		}
	},
	{
		name: 'edit_board_task',
		description: 'Edit a team board task card.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'string', description: 'Board task ID (with or without board- prefix)' },
				title: { type: 'string' },
				details: { type: 'string' },
				due_date: { type: 'string', description: 'YYYY-MM-DD' },
				status: { type: 'string', enum: ['open', 'in_progress', 'done'] },
				person_ids: { type: 'array', items: { type: 'integer' } },
				subteam_ids: { type: 'array', items: { type: 'integer' } }
			},
			required: ['id', 'title', 'due_date']
		},
		run: async (_env, _v, args, dispatch) => {
			const raw = s(args.id, 100).replace(/^board-/, '');
			if (!raw) throw new Error('id is required.');
			return dispatch(`/board-tasks/${raw}/edit`, {
				title: s(args.title, 200),
				details: s(args.details, 5000),
				due_date: s(args.due_date, 20),
				status: s(args.status, 20) || 'open',
				person: numList(args.person_ids),
				subteam: numList(args.subteam_ids)
			});
		}
	},
	{
		name: 'claim_board_task',
		description: 'Claim or unclaim a team board task card.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'string', description: 'Board task ID (with or without board- prefix)' } },
			required: ['id']
		},
		run: async (_env, _v, args, dispatch) => {
			const raw = s(args.id, 100).replace(/^board-/, '');
			if (!raw) throw new Error('id is required.');
			return dispatch(`/board-tasks/${raw}/claim`, {});
		}
	},
	{
		name: 'comment_board_task',
		description: 'Add a comment to a team board task card.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'string', description: 'Board task ID (with or without board- prefix)' },
				body: { type: 'string', description: 'Comment text' }
			},
			required: ['id', 'body']
		},
		run: async (_env, _v, args, dispatch) => {
			const raw = s(args.id, 100).replace(/^board-/, '');
			if (!raw) throw new Error('id is required.');
			return dispatch(`/board-tasks/${raw}/comment`, { body: s(args.body, 5000) });
		}
	},

	// ---------- Meetings ----------
	{
		name: 'list_meetings',
		description: 'List meetings and club events you are on (upcoming by default).',
		inputSchema: {
			type: 'object',
			properties: {
				days_back: { type: 'integer', description: 'Days in the past to include (default 0, max 90)' },
				days_ahead: { type: 'integer', description: 'Days ahead to include (default 30, max 180)' }
			}
		},
		run: async (env, v, args) => {
			const today = todayIn(env.TIMEZONE);
			const back = Math.min(90, Math.max(0, n(args.days_back) ?? 0));
			const ahead = Math.min(180, Math.max(1, n(args.days_ahead) ?? 30));
			const rows = await all<MeetingRow>(env.DB, MY_MEETINGS, v.id, addDays(today, -back), addDays(today, ahead));
			return { count: rows.length, meetings: rows.map((m) => meetingJson(m, env.APP_URL)) };
		}
	},
	{
		name: 'get_meeting',
		description: 'Get details for a meeting: metadata, agenda items, checklist, decisions (open questions and what was decided), the agenda with its checklist and decisions as one text (agenda_document), attendance, summaries, updates, and action items.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'integer', description: 'Meeting ID' } },
			required: ['id']
		},
		run: async (env, v, args) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			const m = await first<MeetingRow>(env.DB, `${MEETING_SELECT} WHERE m.id = ?`, mid);
			if (!m) throw new Error('Meeting not found.');
			if (m.team_kind === 'exec' && !isExec(v)) throw new Error('Meeting not found.');
			const [agendaItems, attendance, actions, updates, checklist, decisions] = await Promise.all([
				all(env.DB, 'SELECT * FROM meeting_agenda_items WHERE meeting_id = ? ORDER BY sort, id', mid).catch(() => []),
				all(
					env.DB,
					'SELECT a.member_id, m.name, a.status, a.self_report FROM attendance a JOIN members m ON m.id = a.member_id WHERE a.meeting_id = ? ORDER BY m.name COLLATE NOCASE',
					mid
				).catch(() => []),
				all<TaskRow>(env.DB, `${TASK_SELECT} WHERE t.meeting_id = ? ORDER BY t.id`, mid).catch(() => []),
				all(
					env.DB,
					'SELECT u.member_id, m.name, u.body, u.updated_at FROM meeting_updates u JOIN members m ON m.id = u.member_id WHERE u.meeting_id = ? ORDER BY u.updated_at DESC',
					mid
				).catch(() => []),
				all<{ id: number; title: string; done: number }>(env.DB, 'SELECT id, title, done FROM meeting_checklist WHERE meeting_id = ? ORDER BY sort, id', mid).catch(() => []),
				all<{ id: number; question: string; summary: string; kb_slug: string; kb_title: string }>(
					env.DB,
					"SELECT id, question, summary, kb_slug, kb_title FROM meeting_decisions WHERE meeting_id = ? ORDER BY summary != '', id",
					mid
				).catch(() => [])
			]);
			const callPresence = env.MEETING_ROOMS
				? await env.MEETING_ROOMS.get(env.MEETING_ROOMS.idFromName(`meeting-${mid}`))
						.fetch(`https://meeting-room/meeting-${mid}/presence`)
						.then((r) => (r.ok ? (r.json() as Promise<{ count: number; peers: Array<{ memberId: number; name: string }> }>) : { count: 0, peers: [] }))
						.catch(() => ({ count: 0, peers: [] }))
				: { count: 0, peers: [] };
			return {
				meeting: meetingJson(m, env.APP_URL),
				call: {
					join_url: `${env.APP_URL}/meetings/${mid}?join=1`,
					active_count: callPresence.count,
					participants: callPresence.peers.map((p) => ({ member_id: p.memberId, name: p.name }))
				},
				// The agenda, checklist and decisions as the one text the Hub's Edit box opens: change it and pass it to save_meeting_agenda.
				agenda_document: agendaDocument(
					m.agenda,
					checklist.map((c) => ({ title: c.title, done: !!c.done })),
					decisions
				),
				notes: m.notes,
				agenda_items: agendaItems,
				checklist: checklist.map((c) => ({ id: c.id, title: c.title, done: !!c.done })),
				// `decided` is false while a question is still open; `summary` is then empty.
				decisions: decisions.map((d) => ({ ...d, decided: !!d.summary })),
				attendance,
				updates,
				actions: actions.map((t) => taskJson(t, env.APP_URL))
			};
		}
	},
	{
		name: 'create_meeting',
		description: 'Schedule a new team meeting or club event (execs and team leads).',
		inputSchema: {
			type: 'object',
			properties: {
				title: { type: 'string' },
				date: { type: 'string', description: 'YYYY-MM-DD' },
				time: { type: 'string', description: 'Optional HH:MM' },
				end_time: { type: 'string', description: 'Optional HH:MM' },
				location: { type: 'string' },
				doc_url: { type: 'string' },
				agenda: { type: 'string' },
				kind: { type: 'string', enum: ['meeting', 'event'] },
				team_ids: { type: 'array', items: { type: 'integer' }, description: 'Team IDs (required for team meetings)' },
				all_leads: { type: 'boolean' },
				repeat: { type: 'integer', description: 'Repeat interval in days (0, 7, or 14)' },
				until: { type: 'string', description: 'Repeat end date YYYY-MM-DD' },
				notify: { type: 'boolean', description: 'Email everyone immediately on creation' }
			},
			required: ['title', 'date']
		},
		run: async (_env, _v, args, dispatch) =>
			dispatch('/meetings', {
				title: s(args.title, 200),
				date: s(args.date, 20),
				time: s(args.time, 10),
				end_time: s(args.end_time, 10),
				location: s(args.location, 300),
				doc_url: s(args.doc_url, 500),
				agenda: s(args.agenda, 5000),
				kind: args.kind === 'event' ? 'event' : 'meeting',
				team: numList(args.team_ids),
				all_leads: args.all_leads ? '1' : '0',
				repeat: n(args.repeat) ?? 0,
				until: s(args.until, 20),
				notify: args.notify ? '1' : '0'
			})
	},
	{
		name: 'edit_meeting',
		description: 'Edit a meeting (title, date, time, location, agenda, notes, etc.).',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				fields: { type: 'object', description: 'Form fields to submit (title, date, time, end_time, location, agenda, notes, reason, etc.)' }
			},
			required: ['id', 'fields']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			return dispatch(`/meetings/${mid}`, strRecord(args.fields));
		}
	},
	{
		name: 'delete_meeting',
		description: 'Cancel/delete a meeting (provide reason for upcoming meetings so attendees are notified).',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				reason: { type: 'string', description: 'Reason for canceling (required for upcoming meetings)' },
				series: { type: 'boolean', description: 'Also cancel later meetings in the series' }
			},
			required: ['id']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			return dispatch(`/meetings/${mid}/delete${args.series ? '?series=1' : ''}`, { reason: s(args.reason, 500) });
		}
	},
	{
		name: 'announce_meeting',
		description: 'Email everyone on an upcoming meeting now.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'integer', description: 'Meeting ID' } },
			required: ['id']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			return dispatch(`/meetings/${mid}/announce`, {});
		}
	},
	{
		name: 'set_meeting_attendance',
		description: 'Record attendance for a meeting. Pass statuses as { "<member_id>": "present"|"late"|"excused"|"absent" }.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				statuses: { type: 'object', description: 'Map of member ID to present, late, excused, or absent' }
			},
			required: ['id', 'statuses']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			const raw = strRecord(args.statuses);
			const fields: Record<string, string> = {};
			for (const [k, val] of Object.entries(raw)) {
				const key = k.startsWith('att_') ? k : `att_${k}`;
				fields[key] = String(val);
			}
			return dispatch(`/meetings/${mid}/attendance`, fields);
		}
	},
	{
		name: 'check_in_meeting',
		description: 'Self check-in to a meeting you are on.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				status: { type: 'string', enum: ['present', 'late'], description: 'present = Here (the default), late = Partial' }
			},
			required: ['id']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			// The route takes the same two answers as the page's Here / Partial buttons.
			return dispatch(`/meetings/${mid}/check-in`, { status: args.status === 'late' ? 'late' : 'present' });
		}
	},
	{
		name: 'add_meeting_agenda',
		description: "Add one line to a meeting's agenda, leaving the rest of it as it is. Use save_meeting_agenda to rewrite the whole agenda.",
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				title: { type: 'string', description: 'Agenda item title' },
				duration: { type: 'integer', description: 'Optional duration in minutes' }
			},
			required: ['id', 'title']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			return dispatch(`/meetings/${mid}/agenda`, {
				title: s(args.title, 200),
				...(n(args.duration) ? { duration: n(args.duration)! } : {})
			});
		}
	},
	{
		name: 'save_meeting_agenda',
		description:
			"Save a meeting's agenda as Markdown text. The text can also carry the meeting's checklist and decisions, the same way the Hub's Edit box does: lines under a \"## Checklist\" heading (\"- [ ] item\", \"- [x] done item\") and under a \"## Decisions\" heading (\"- question\", or \"- question → what was decided\"). A list whose heading is in the text is made to match those lines; a list whose heading is left out is not touched. get_meeting returns this text as agenda_document.",
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				body: { type: 'string', description: 'Markdown agenda text, optionally with ## Checklist and ## Decisions sections' }
			},
			required: ['id', 'body']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			if (typeof args.body !== 'string') throw new Error('body is required.');
			return dispatch(`/meetings/${mid}/agenda`, { agenda: s(args.body, 80_000) });
		}
	},
	{
		name: 'save_meeting_update',
		description: 'Submit or update your written pre-meeting progress update.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				body: { type: 'string', description: 'Your written update' }
			},
			required: ['id', 'body']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			return dispatch(`/meetings/${mid}/update`, { body: s(args.body, 5000) });
		}
	},
	{
		name: 'save_meeting_summary',
		description: 'Save a meeting notes / summary Markdown document.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				body: { type: 'string', description: 'Markdown notes text' }
			},
			required: ['id', 'body']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			return dispatch(`/meetings/${mid}/summary`, { notes: s(args.body, 50_000) });
		}
	},
	{
		name: 'manage_meeting_checklist',
		description: "Add, edit, toggle, or delete an item on a meeting's checklist. Items can be written before the meeting and ticked off during it; get_meeting lists them with their IDs.",
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				op: { type: 'string', enum: ['add', 'edit', 'toggle', 'delete'], description: 'Operation (default: add)' },
				title: { type: 'string', description: 'Checklist item text (for add or edit)' },
				item_id: { type: 'integer', description: 'Checklist item ID (for edit, toggle or delete)' }
			},
			required: ['id']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			return dispatch(`/meetings/${mid}/checklist`, {
				op: s(args.op, 20) || 'add',
				title: s(args.title, 300),
				item_id: args.item_id !== undefined ? String(n(args.item_id) ?? '') : ''
			});
		}
	},
	{
		name: 'add_meeting_decision',
		description:
			'Add a decision to a meeting. Give `question` alone to write down something to decide (before or during the meeting), `summary` alone to record a decision, or both. A Knowledge Base page is optional. Use edit_meeting_decision to record what was decided on an open question.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				question: { type: 'string', description: 'What is to be decided' },
				summary: { type: 'string', description: 'What was decided (leave out while it is still open)' },
				kb_slug: { type: 'string', description: 'Optional Knowledge Base page slug to link to' },
				append_kb: { type: 'boolean', description: 'When a summary and kb_slug are given, also append the decision to that page (default: true)' }
			},
			required: ['id']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			const question = s(args.question, 2000);
			const summary = s(args.summary, 2000);
			if (!question && !summary) throw new Error('Give a question, a summary, or both.');
			return dispatch(`/meetings/${mid}/decisions`, {
				op: 'add',
				question,
				summary,
				kb_slug: s(args.kb_slug, 120),
				append_kb: args.append_kb === false ? '0' : '1'
			});
		}
	},
	{
		name: 'edit_meeting_decision',
		description:
			"Change or delete one of a meeting's decisions (get_meeting lists them with their IDs). Give `summary` to record what was decided on an open question; an empty summary makes it open again. Fields left out keep their value.",
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				decision_id: { type: 'integer', description: 'Decision ID' },
				op: { type: 'string', enum: ['edit', 'delete'], description: 'Operation (default: edit)' },
				question: { type: 'string', description: 'What is to be decided' },
				summary: { type: 'string', description: 'What was decided' },
				kb_slug: { type: 'string', description: 'Knowledge Base page slug to link to (empty removes the link)' },
				append_kb: { type: 'boolean', description: 'When this records the decision for the first time and it has a page, also append it to that page (default: true)' }
			},
			required: ['id', 'decision_id']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			const decisionId = n(args.decision_id);
			if (!mid || !decisionId) throw new Error('id and decision_id are required.');
			if (s(args.op, 20) === 'delete') return dispatch(`/meetings/${mid}/decisions`, { op: 'delete', decision_id: decisionId });
			const text = (v: unknown, max: number) => (typeof v === 'string' ? s(v, max) : undefined);
			return dispatch(`/meetings/${mid}/decisions`, {
				op: 'edit',
				decision_id: decisionId,
				question: text(args.question, 2000),
				summary: text(args.summary, 2000),
				kb_slug: text(args.kb_slug, 120),
				append_kb: args.append_kb === false ? '0' : '1'
			});
		}
	},
	{
		name: 'add_meeting_actions',
		description: 'Create action item tasks from a meeting.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Meeting ID' },
				titles: { type: 'array', items: { type: 'string' } },
				assignees: { type: 'array', items: { type: 'integer' } },
				due_dates: { type: 'array', items: { type: 'string' }, description: 'YYYY-MM-DD per item' }
			},
			required: ['id', 'titles', 'assignees', 'due_dates']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			return dispatch(`/meetings/${mid}/actions`, {
				title: Array.isArray(args.titles) ? args.titles.map((x) => s(x, 200)) : [],
				assignee: numList(args.assignees),
				due_date: Array.isArray(args.due_dates) ? args.due_dates.map((x) => s(x, 20)) : []
			});
		}
	},

	// ---------- Teams & Subteams ----------
	{
		name: 'list_teams',
		description: 'List active club teams visible to you.',
		inputSchema: { type: 'object', properties: {} },
		run: async (env, v) => {
			const rows = await all<{ id: number; name: string; kind: 'exec' | 'project'; description: string; members: number }>(
				env.DB,
				`SELECT t.id, t.name, t.kind, t.description,
					(SELECT COUNT(*) FROM team_members tm JOIN members m ON m.id = tm.member_id WHERE tm.team_id = t.id AND m.active = 1) AS members
				 FROM teams t
				 WHERE t.archived = 0 AND (t.kind != 'exec' OR ?1 = 1)
				 ORDER BY CASE WHEN t.kind = 'exec' THEN 0 ELSE 1 END, t.name COLLATE NOCASE`,
				isExec(v) ? 1 : 0
			);
			return {
				count: rows.length,
				teams: rows.map((t) => ({
					...t,
					is_member: v.teamIds.has(t.id) || (t.kind === 'exec' && isExec(v)),
					url: `${env.APP_URL}/teams/${t.id}`
				}))
			};
		}
	},
	{
		name: 'get_team',
		description: 'Get details for a team: members, subteams, and open board tasks.',
		inputSchema: {
			type: 'object',
			properties: { team_id: { type: 'integer', description: 'Team ID' } },
			required: ['team_id']
		},
		run: async (env, v, args) => {
			const teamId = n(args.team_id);
			if (!teamId) throw new Error('team_id is required.');
			const team = await first<Team>(env.DB, 'SELECT * FROM teams WHERE id = ?', teamId);
			if (!team || (team.kind === 'exec' && !isExec(v))) throw new Error('Team not found.');
			const [roster, subteams, board] = await Promise.all([
				all<RosterMember>(
					env.DB,
					`SELECT m.id, m.name, m.email, m.role, m.available_hours, tm.is_lead, tm.title, tm.can_manage_page
					 FROM team_members tm JOIN members m ON m.id = tm.member_id
					 WHERE tm.team_id = ? AND m.active = 1
					 ORDER BY m.role = 'exec' DESC, tm.is_lead DESC, tm.title = '', m.name COLLATE NOCASE`,
					team.id
				),
				all<Subteam>(env.DB, 'SELECT * FROM subteams WHERE team_id = ? ORDER BY archived, name COLLATE NOCASE', team.id).catch(() => []),
				all<Pick<BoardTask, 'id' | 'title' | 'details' | 'due_date' | 'status' | 'team_name'>>(
					env.DB,
					`SELECT b.id, b.title, b.details, b.due_date, b.status, t.name AS team_name
					 FROM board_tasks b JOIN teams t ON t.id = b.team_id
					 WHERE b.team_id = ? AND b.status != 'done' ORDER BY b.due_date, b.id`,
					team.id
				).catch(() => [])
			]);
			return {
				id: team.id,
				name: team.name,
				kind: team.kind,
				description: team.description,
				url: `${env.APP_URL}/teams/${team.id}`,
				members: roster.map((m) => ({
					id: m.id,
					name: m.name,
					...(isExec(v) ? { email: m.email } : {}),
					role: m.role,
					is_lead: !!m.is_lead,
					title: m.title,
					can_edit_page: m.role === 'exec' || !!m.can_manage_page
				})),
				subteams: subteams.filter((st) => !st.archived).map((st) => ({ id: st.id, name: st.name, description: st.description })),
				board_tasks: board.map((b) => boardJson(b, env.APP_URL))
			};
		}
	},
	{
		name: 'get_all_leads',
		description: 'The All Leads page, for leads and execs: who is on the all-lead meetings (everyone marked Lead on a team, and the execs), the next all-lead meetings, and its document.',
		inputSchema: { type: 'object', properties: {} },
		run: async (env, v) => {
			if (!(await onAllLeads(env.DB, v))) throw new Error('Only leads and execs can open the All Leads page.');
			const today = todayIn(env.TIMEZONE);
			const [roster, meetings] = await Promise.all([
				allLeadsRoster(env.DB),
				all<{ id: number; title: string; date: string; time: string; location: string }>(
					env.DB,
					'SELECT id, title, date, time, location FROM meetings WHERE all_leads = 1 AND date >= ? ORDER BY date, time LIMIT 10',
					today
				)
			]);
			return {
				name: 'All Leads',
				url: `${env.APP_URL}${ALL_LEADS_PATH}`,
				document: { slug: ALL_LEADS_SLUG, url: `${env.APP_URL}/handbook/${ALL_LEADS_SLUG}` },
				members: roster.map((m) => ({ id: m.id, name: m.name, role: m.role, leads: m.leads ? m.leads.split(', ') : [], weekly_hours: m.available_hours })),
				upcoming_meetings: meetings.map((m) => ({ ...m, url: `${env.APP_URL}/meetings/${m.id}` }))
			};
		}
	},
	{
		name: 'add_team_member',
		description: 'Add an existing roster member (by member_id) or new person (by name + email) to a team.',
		inputSchema: {
			type: 'object',
			properties: {
				team_id: { type: 'integer' },
				member_id: { type: 'integer', description: 'Existing member ID' },
				name: { type: 'string', description: 'New person full name (if not on roster)' },
				email: { type: 'string', description: 'New person email (if not on roster)' },
				lead: { type: 'boolean', description: 'Make them a team lead (execs only)' }
			},
			required: ['team_id']
		},
		run: async (_env, _v, args, dispatch) => {
			const teamId = n(args.team_id);
			if (!teamId) throw new Error('team_id is required.');
			return dispatch(`/teams/${teamId}/members`, {
				member: n(args.member_id) ?? '',
				name: s(args.name, 100),
				email: s(args.email, 200),
				lead: args.lead ? '1' : '0'
			});
		}
	},
	{
		name: 'update_team_member',
		description: 'Update a member’s title on a team, whether they lead it, or whether they can edit the team’s page. Only the fields given change.',
		inputSchema: {
			type: 'object',
			properties: {
				team_id: { type: 'integer' },
				member_id: { type: 'integer' },
				lead: { type: 'boolean' },
				title: { type: 'string' },
				can_edit_page: { type: 'boolean', description: 'Let this person edit the team’s page and document. Execs already can.' }
			},
			required: ['team_id', 'member_id']
		},
		run: async (_env, _v, args, dispatch) => {
			const teamId = n(args.team_id);
			const memberId = n(args.member_id);
			if (!teamId || !memberId) throw new Error('team_id and member_id are required.');
			return dispatch(`/teams/${teamId}/members/${memberId}`, {
				...(typeof args.lead === 'boolean' ? { lead: args.lead ? '1' : '0' } : {}),
				...(typeof args.title === 'string' ? { title: s(args.title, 80) } : {}),
				...(typeof args.can_edit_page === 'boolean' ? { page: args.can_edit_page ? '1' : '0' } : {})
			});
		}
	},
	{
		name: 'remove_team_member',
		description: 'Remove a member from a team.',
		inputSchema: {
			type: 'object',
			properties: { team_id: { type: 'integer' }, member_id: { type: 'integer' } },
			required: ['team_id', 'member_id']
		},
		run: async (_env, _v, args, dispatch) => {
			const teamId = n(args.team_id);
			const memberId = n(args.member_id);
			if (!teamId || !memberId) throw new Error('team_id and member_id are required.');
			return dispatch(`/teams/${teamId}/members/${memberId}/remove`, {});
		}
	},
	{
		name: 'create_subteam',
		description: 'Create a subteam under a team.',
		inputSchema: {
			type: 'object',
			properties: {
				team_id: { type: 'integer' },
				name: { type: 'string' },
				description: { type: 'string' }
			},
			required: ['team_id', 'name']
		},
		run: async (_env, _v, args, dispatch) => {
			const teamId = n(args.team_id);
			if (!teamId) throw new Error('team_id is required.');
			return dispatch(`/teams/${teamId}/subteams`, { name: s(args.name, 100), description: s(args.description, 500) });
		}
	},
	{
		name: 'update_team_profile',
		description: 'Update a team’s description and resource links (Discord, Drive, GitHub, Cal.com).',
		inputSchema: {
			type: 'object',
			properties: {
				team_id: { type: 'integer' },
				description: { type: 'string' },
				discord_url: { type: 'string' },
				drive_url: { type: 'string' },
				github_url: { type: 'string' },
				cal_url: { type: 'string' }
			},
			required: ['team_id']
		},
		run: async (_env, _v, args, dispatch) => {
			const teamId = n(args.team_id);
			if (!teamId) throw new Error('team_id is required.');
			return dispatch(`/teams/${teamId}/profile`, {
				description: s(args.description, 500),
				discord_url: s(args.discord_url, 500),
				drive_url: s(args.drive_url, 500),
				github_url: s(args.github_url, 500),
				cal_url: s(args.cal_url, 500)
			});
		}
	},

	// ---------- People ----------
	{
		name: 'list_people',
		description: 'List active club members on the roster.',
		inputSchema: {
			type: 'object',
			properties: { q: { type: 'string', description: 'Optional name/email/major search' } }
		},
		run: async (env, v, args) => {
			const q = s(args.q, 100).toLowerCase();
			const exec = isExec(v);
			const rows = await all<Pick<Member, 'id' | 'name' | 'email' | 'role' | 'title' | 'major' | 'discord' | 'github' | 'linkedin'>>(
				env.DB,
				'SELECT id, name, email, role, title, major, discord, github, linkedin FROM members WHERE active = 1 ORDER BY name COLLATE NOCASE'
			).catch(() =>
				all<Pick<Member, 'id' | 'name' | 'email' | 'role' | 'title' | 'major' | 'discord' | 'github'>>(
					env.DB,
					'SELECT id, name, email, role, title, major, discord, github FROM members WHERE active = 1 ORDER BY name COLLATE NOCASE'
				)
			);
			const filtered = q
				? rows.filter((m) => `${m.name} ${exec ? m.email : ''} ${m.title} ${m.major ?? ''}`.toLowerCase().includes(q))
				: rows;
			return {
				count: filtered.length,
				people: filtered.map((m) => ({
					id: m.id,
					name: m.name,
					...(exec ? { email: m.email } : {}),
					role: m.role,
					title: m.title,
					major: m.major ?? '',
					discord: m.discord,
					github: m.github ?? '',
					linkedin: m.linkedin ?? '',
					url: `${env.APP_URL}/people/${m.id}`
				}))
			};
		}
	},
	{
		name: 'add_person',
		description: 'Add a person to the club roster (execs only).',
		allow: isExec,
		inputSchema: {
			type: 'object',
			properties: {
				name: { type: 'string' },
				email: { type: 'string' },
				role: { type: 'string', enum: ['member', 'exec'] },
				team_id: { type: 'integer' }
			},
			required: ['name', 'email']
		},
		run: async (_env, _v, args, dispatch) =>
			dispatch('/people/add', {
				name: s(args.name, 100),
				email: s(args.email, 200),
				role: args.role === 'exec' ? 'exec' : 'member',
				...(n(args.team_id) ? { team: n(args.team_id)! } : {})
			})
	},
	{
		name: 'import_people',
		description: 'Bulk import roster members, one per line: "Name, email" or "Name, email, exec" (execs only).',
		allow: isExec,
		inputSchema: {
			type: 'object',
			properties: { lines: { type: 'string' } },
			required: ['lines']
		},
		run: async (_env, _v, args, dispatch) => dispatch('/people/import', { lines: s(args.lines, 50_000) })
	},
	{
		name: 'update_person',
		description: 'Update a member profile (your own, or anyone’s if exec).',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Member ID' },
				name: { type: 'string' },
				email: { type: 'string' },
				title: { type: 'string' },
				major: { type: 'string' },
				discord: { type: 'string' },
				github: { type: 'string' },
				linkedin: { type: 'string', description: 'LinkedIn profile URL (https://www.linkedin.com/in/...)' },
				role: { type: 'string', enum: ['member', 'exec'] },
				active: { type: 'boolean' }
			},
			required: ['id', 'name', 'email']
		},
		run: async (_env, _v, args, dispatch) => {
			const mid = n(args.id);
			if (!mid) throw new Error('id is required.');
			return dispatch(`/people/${mid}`, {
				name: s(args.name, 100),
				email: s(args.email, 200),
				...(args.title !== undefined ? { title: s(args.title, 60) } : {}),
				...(args.major !== undefined ? { major: s(args.major, 120) } : {}),
				...(args.discord !== undefined ? { discord: s(args.discord, 100) } : {}),
				...(args.github !== undefined ? { github: s(args.github, 100) } : {}),
				...(args.linkedin !== undefined ? { linkedin: s(args.linkedin, 300) } : {}),
				...(args.role ? { role: s(args.role, 20) } : {}),
				active: args.active === false ? '' : '1'
			});
		}
	},

	// ---------- Knowledge Base ----------
	{
		name: 'list_knowledge',
		description: 'List Knowledge Base pages you can read.',
		inputSchema: { type: 'object', properties: {} },
		run: async (env, v) => {
			const rows = await all<{ id: number; slug: string; title: string; area: string; audience: 'public' | 'members' | 'execs'; updated_at: string | null }>(
				env.DB,
				`SELECT p.id, p.slug, p.title, p.area, p.audience,
				        (SELECT max(v.edited_at) FROM kb_versions v WHERE v.page_id = p.id) AS updated_at
				 FROM kb_pages p LEFT JOIN teams t ON t.id = p.team_id
				 WHERE p.removed_at = '' AND (p.team_id IS NULL OR t.archived = 0)
				 ORDER BY p.sort, p.id`
			);
			const readable = rows.filter((p) => canRead(v, p));
			return {
				count: readable.length,
				pages: readable.map((p) => ({
					slug: p.slug,
					title: p.title,
					section: p.area,
					audience: p.audience,
					updated_at: p.updated_at,
					url: `${env.APP_URL}/handbook/${p.slug}`
				}))
			};
		}
	},
	{
		name: 'get_knowledge',
		description: 'Read a Knowledge Base page by its slug (includes version id for saving edits).',
		inputSchema: {
			type: 'object',
			properties: { slug: { type: 'string', description: 'Page slug (from list_knowledge)' } },
			required: ['slug']
		},
		run: async (env, v, args) => {
			const slug = s(args.slug, 120);
			if (!slug) throw new Error('slug is required.');
			const page = await first<{ id: number; slug: string; title: string; area: string; audience: 'public' | 'members' | 'execs' }>(
				env.DB,
				`SELECT p.id, p.slug, p.title, p.area, p.audience
				 FROM kb_pages p LEFT JOIN teams t ON t.id = p.team_id
				 WHERE p.slug = ? AND p.removed_at = '' AND (p.team_id IS NULL OR t.archived = 0)`,
				slug
			);
			if (!page || !canRead(v, page)) throw new Error('Knowledge page not found.');
			const latest = await latestVersion(env.DB, page.id);
			return {
				slug: page.slug,
				title: page.title,
				section: page.area,
				audience: page.audience,
				version_id: latest?.id ?? 0,
				url: `${env.APP_URL}/handbook/${page.slug}`,
				body: latest?.body ?? ''
			};
		}
	},
	{
		name: 'create_knowledge_page',
		description: 'Create a new Knowledge Base page (execs only).',
		allow: isExec,
		inputSchema: {
			type: 'object',
			properties: {
				title: { type: 'string' },
				area: { type: 'string', description: 'Section name' },
				audience: { type: 'string', enum: ['members', 'execs'] }
			},
			required: ['title']
		},
		run: async (_env, _v, args, dispatch) =>
			dispatch('/handbook?/create', {
				title: s(args.title, 120),
				area: s(args.area, 60),
				audience: args.audience === 'execs' ? 'execs' : 'members'
			})
	},
	{
		name: 'save_knowledge_page',
		description: 'Save updated markdown body for a Knowledge Base page (automatically uses latest version id unless base is provided).',
		inputSchema: {
			type: 'object',
			properties: {
				slug: { type: 'string' },
				body: { type: 'string' },
				note: { type: 'string', description: 'Optional commit message' },
				base: { type: 'integer', description: 'Optional expected version_id for optimistic locking' }
			},
			required: ['slug', 'body']
		},
		run: async (env, _v, args, dispatch) => {
			const slug = s(args.slug, 120);
			if (!slug) throw new Error('slug is required.');
			let base = n(args.base);
			if (base === null) {
				const page = await first<{ id: number }>(env.DB, "SELECT id FROM kb_pages WHERE slug = ? AND removed_at = ''", slug);
				if (!page) throw new Error('Knowledge page not found.');
				base = (await latestVersion(env.DB, page.id))?.id ?? 0;
			}
			return dispatch(`/handbook/${encodeURIComponent(slug)}?/save`, {
				body: typeof args.body === 'string' ? args.body : '',
				note: s(args.note, 200),
				base
			});
		}
	},
	{
		name: 'remove_knowledge_page',
		description: 'Soft-remove a Knowledge Base page (execs only).',
		allow: isExec,
		inputSchema: {
			type: 'object',
			properties: { slug: { type: 'string' } },
			required: ['slug']
		},
		run: async (_env, _v, args, dispatch) => {
			const slug = s(args.slug, 120);
			if (!slug) throw new Error('slug is required.');
			return dispatch(`/handbook/${encodeURIComponent(slug)}?/remove`, {});
		}
	},

	// ---------- Business / Exec: Outreach Contacts ----------
	{
		name: 'list_contacts',
		description: 'List or search external outreach contacts (execs and Business team only).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				q: { type: 'string', description: 'Optional search query' },
				status: { type: 'string', description: 'Optional exact status filter' },
				kind: { type: 'string', description: 'Optional exact kind filter' }
			}
		},
		run: async (env, _v, args) => {
			const rows = await listOutreach(env.DB, { q: s(args.q, 100), status: s(args.status, 80), kind: s(args.kind, 80) });
			return { count: rows.length, contacts: rows };
		}
	},
	{
		name: 'get_contact',
		description: 'Get one outreach contact by ID (execs and Business team only).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'integer' } },
			required: ['id']
		},
		run: async (env, _v, args) => {
			const cid = n(args.id);
			if (!cid) throw new Error('id is required.');
			const row = await outreachById(env.DB, cid);
			if (!row) throw new Error('Contact not found.');
			return { contact: row, url: `${env.APP_URL}/outreach/${row.id}` };
		}
	},
	{
		name: 'create_contact',
		description: 'Add a new external outreach contact (execs and Business team only).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				organization: { type: 'string' },
				name: { type: 'string' },
				kind: { type: 'string' },
				region: { type: 'string' },
				email: { type: 'string' },
				phone: { type: 'string' },
				link: { type: 'string' },
				purpose: { type: 'string' },
				owner: { type: 'string' },
				status: { type: 'string' },
				priority: { type: 'string' },
				amount: { type: 'string' },
				outcome: { type: 'string' },
				notes: { type: 'string' },
				source: { type: 'string' }
			}
		},
		run: async (env, v, args) => {
			const form: Record<string, string> = {};
			for (const [k, val] of Object.entries(args)) if (typeof val === 'string') form[k] = val;
			const { values, error } = readOutreach(form);
			if (error === 'missing') throw new Error('Provide at least organization or name.');
			if (error === 'email') throw new Error('Invalid email address.');
			const id = await addOutreach(env.DB, values);
			if (id) {
				const after = await snapshotOutreach(env.DB, id);
				await recordEdit(env.DB, {
					entityType: 'outreach',
					entityId: id,
					action: 'create',
					summary: `Created ${values.organization || values.name || `contact #${id}`}`,
					after,
					editor: v
				});
			}
			return { id, url: `${env.APP_URL}/outreach/${id}` };
		}
	},
	{
		name: 'update_contact',
		description: 'Update an outreach contact (execs and Business team only).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer' },
				fields: { type: 'object', description: 'Fields to update (organization, name, kind, region, email, phone, link, purpose, owner, status, priority, amount, outcome, notes, source)' }
			},
			required: ['id', 'fields']
		},
		run: async (env, _v, args, dispatch) => {
			const cid = n(args.id);
			if (!cid) throw new Error('id is required.');
			const existing = await outreachById(env.DB, cid);
			if (!existing) throw new Error('Contact not found.');
			const patch = strRecord(args.fields);
			return dispatch(`/outreach/${cid}?/save`, {
				organization: existing.organization,
				name: existing.name,
				kind: existing.kind,
				region: existing.region,
				email: existing.email,
				phone: existing.phone,
				link: existing.link,
				purpose: existing.purpose,
				owner: existing.owner,
				status: existing.status,
				priority: existing.priority,
				amount: existing.amount,
				outcome: existing.outcome,
				notes: existing.notes,
				source: existing.source,
				...patch
			});
		}
	},
	{
		name: 'delete_contact',
		description: 'Delete a single outreach contact by ID (execs and Business team only).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'integer' } },
			required: ['id']
		},
		run: async (_env, _v, args, dispatch) => {
			const cid = n(args.id);
			if (!cid) throw new Error('id is required.');
			return dispatch(`/outreach/${cid}?/delete`, {});
		}
	},
	{
		name: 'bulk_update_contacts',
		description: 'Bulk update status, priority, kind, owner, or region across multiple contacts (execs and Business team only).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				ids: { type: 'array', items: { type: 'integer' }, description: 'Contact IDs to update' },
				field: { type: 'string', enum: ['status', 'priority', 'kind', 'owner', 'region'] },
				value: { type: 'string', description: 'New value (empty string clears the field)' }
			},
			required: ['ids', 'field', 'value']
		},
		run: async (env, v, args) => {
			const ids = numList(args.ids);
			const field = s(args.field, 40);
			if (!ids.length) throw new Error('ids must be a non-empty list of contact IDs.');
			if (!isBulkField(field)) throw new Error('field must be status, priority, kind, owner, or region.');
			const value = typeof args.value === 'string' ? args.value : '';
			const befores = await Promise.all(ids.map((id) => snapshotOutreach(env.DB, id)));
			const updated = await bulkUpdateOutreach(env.DB, ids, field, value);
			for (let i = 0; i < ids.length; i++) {
				const before = befores[i];
				if (!before) continue;
				const after = await snapshotOutreach(env.DB, ids[i]);
				await recordEdit(env.DB, {
					entityType: 'outreach',
					entityId: ids[i],
					action: 'bulk_update',
					summary: `Bulk set ${field} to "${value}" on ${before.row.organization || before.row.name || `contact #${ids[i]}`}`,
					before,
					after,
					editor: v
				});
			}
			return { updated, field };
		}
	},
	{
		name: 'bulk_delete_contacts',
		description: 'Delete multiple outreach contacts by ID (execs and Business team only).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: { ids: { type: 'array', items: { type: 'integer' }, description: 'Contact IDs to delete' } },
			required: ['ids']
		},
		run: async (env, v, args) => {
			const ids = numList(args.ids);
			if (!ids.length) throw new Error('ids must be a non-empty list of contact IDs.');
			const befores = await Promise.all(ids.map((id) => snapshotOutreach(env.DB, id)));
			const deleted = await bulkDeleteOutreach(env.DB, ids);
			for (let i = 0; i < ids.length; i++) {
				const before = befores[i];
				if (!before) continue;
				await recordEdit(env.DB, {
					entityType: 'outreach',
					entityId: ids[i],
					action: 'bulk_delete',
					summary: `Deleted ${before.row.organization || before.row.name || `contact #${ids[i]}`}`,
					before,
					editor: v
				});
			}
			return { deleted };
		}
	},

	// ---------- Business / Exec: Website & Social ----------
	{
		name: 'save_site_section',
		description: 'Save a website content section (execs and Business team only). Triggers website rebuild.',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				key: { type: 'string', description: 'Section key (e.g. hero, links, team, ...)' },
				data: { type: 'object', description: 'Section JSON object matching its schema' },
				note: { type: 'string', description: 'Optional change note' }
			},
			required: ['key', 'data']
		},
		run: async (_env, _v, args, dispatch) => {
			const key = s(args.key, 80);
			if (!key) throw new Error('key is required.');
			return dispatch(`/site/${encodeURIComponent(key)}`, {
				data: JSON.stringify(args.data ?? {}),
				note: s(args.note, 200)
			});
		}
	},
	{
		name: 'manage_social_post',
		description: 'Create, update, or delete a social media calendar post (execs and Business team only).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				action: { type: 'string', enum: ['add', 'save', 'delete'] },
				fields: { type: 'object', description: 'Post fields (id, title, platform, status, scheduled_for, caption, link, notes)' }
			},
			required: ['action', 'fields']
		},
		run: async (_env, _v, args, dispatch) => {
			const action = s(args.action, 20);
			if (action !== 'add' && action !== 'save' && action !== 'delete') throw new Error('action must be add, save, or delete.');
			return dispatch(`/site/posts?/${action}`, strRecord(args.fields));
		}
	},

	// ---------- Exec & Business team: Shared Inbox; Exec only: Email Admin ----------
	{
		name: 'list_inbox',
		description: 'List or search shared club inbox threads (execs and Business team).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				folder: { type: 'string', enum: ['open', 'done'], description: 'open (default) or done' },
				q: { type: 'string', description: 'Optional search query across subject, sender/recipient, and body' },
				limit: { type: 'integer', description: 'Max threads (1-100, default 25)' }
			}
		},
		run: async (env, _v, args) => {
			const folder = args.folder === 'done' ? 'done' : 'open';
			const q = s(args.q, 200);
			const limit = Math.min(100, Math.max(1, n(args.limit) ?? 25));
			const threads = (await threadList(env.DB, folder, q)).slice(0, limit);
			return {
				folder,
				q,
				count: threads.length,
				threads: threads.map((t) => ({ ...t, url: `${env.APP_URL}/email/${t.id}` }))
			};
		}
	},
	{
		name: 'bulk_update_inbox',
		description: 'Bulk update shared inbox threads (done, open, read, unread).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				ids: { type: 'array', items: { type: 'integer' }, description: 'Thread IDs' },
				op: { type: 'string', enum: ['done', 'open', 'read', 'unread'] }
			},
			required: ['ids', 'op']
		},
		run: async (_env, _v, args, dispatch) => {
			const ids = numList(args.ids).map(String);
			if (!ids.length) throw new Error('ids must be a non-empty array of integers.');
			const op = s(args.op, 20);
			return dispatch('/email/bulk', { id: ids, op });
		}
	},
	{
		name: 'bulk_update_tasks',
		description: 'Bulk update tasks (done, open, in_progress, drop, or move due_date).',
		inputSchema: {
			type: 'object',
			properties: {
				ids: { type: 'array', items: { type: 'integer' }, description: 'Task IDs' },
				op: { type: 'string', enum: ['done', 'open', 'in_progress', 'drop', 'due'] },
				due_date: { type: 'string', description: 'YYYY-MM-DD (required when op is due)' }
			},
			required: ['ids', 'op']
		},
		run: async (_env, _v, args, dispatch) => {
			const ids = numList(args.ids).map(String);
			if (!ids.length) throw new Error('ids must be a non-empty array of integers.');
			const op = s(args.op, 20);
			return dispatch('/tasks/bulk', { id: ids, op, due_date: s(args.due_date, 20) });
		}
	},
	{
		name: 'get_inbox_thread',
		description: 'Read all messages in a shared club inbox thread (execs and Business team).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: { thread_id: { type: 'integer', description: 'Inbox thread ID' } },
			required: ['thread_id']
		},
		run: async (env, _v, args) => {
			const tid = n(args.thread_id);
			if (!tid) throw new Error('thread_id is required.');
			const thread = await threadById(env.DB, tid);
			if (!thread) throw new Error('Thread not found.');
			const messages = await threadMessages(env.DB, thread.id);
			return {
				thread: { ...thread, url: `${env.APP_URL}/email/${thread.id}` },
				messages: messages.map((m) => ({
					id: m.id,
					direction: m.direction,
					from_name: m.from_name,
					from_email: m.from_email,
					to: m.to_emails,
					cc: m.cc_emails,
					bcc: m.bcc_emails,
					subject: m.subject,
					text: m.text,
					sender: m.sender,
					error: m.error,
					created_at: m.created_at,
					files: m.files.filter((f) => !f.inline).map((f) => ({ id: f.id, name: f.name, size: f.size }))
				}))
			};
		}
	},
	{
		name: 'send_email',
		description: 'Send a new email from the club address (team@agenticaiuw.com) (execs and Business team).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				to: { type: 'string', description: 'Comma-separated recipient addresses' },
				cc: { type: 'string', description: 'Optional comma-separated Cc addresses' },
				bcc: { type: 'string', description: 'Optional comma-separated Bcc addresses' },
				audience: { type: 'string', enum: ['members', 'students'], description: 'Optional nested private-Bcc group: members (active official members) or students (official members + newsletter excluding ForwardFest-only non-students)' },
				all_members: { type: 'boolean', description: 'Shorthand for audience="members"' },
				subject: { type: 'string', description: 'Email subject' },
				text: { type: 'string', description: 'Plain-text email body' }
			},
			required: ['subject', 'text']
		},
		run: async (env, v, args) => {
			const to = addressList(s(args.to, 2000));
			const cc = addressList(s(args.cc, 2000));
			const bcc = addressList(s(args.bcc, 20_000));
			const subject = s(args.subject, 500);
			const text = s(args.text, 50_000);
			if (!to || !cc || !bcc) throw new Error('Check the To, Cc and Bcc addresses.');
			const ccOnly = cc.filter((e) => !to.includes(e));
			const aud = args.audience === 'students' ? 'students' : args.audience === 'members' || args.all_members === true ? 'members' : '';
			const groupBcc =
				aud === 'students'
					? await studentAudienceEmails(env.DB, env.MAIL_FROM)
					: aud === 'members'
						? await activeMemberEmails(env.DB, env.MAIL_FROM)
						: [];
			const bccOnly = [...new Set([...bcc, ...groupBcc])].filter((e) => !to.includes(e) && !ccOnly.includes(e));
			if (!recipientsOk(to, ccOnly, bccOnly)) throw new Error('Provide at least one valid To or Bcc recipient (at most 50 visible addresses).');
			if (!subject) throw new Error('subject is required.');
			if (!text) throw new Error('text is required.');
			const res = await sendNewMessage(env, v.id, subject, { to, cc: ccOnly, bcc: bccOnly, text, files: [] }, env.TIMEZONE);
			if (!res.ok) throw new Error(res.error ?? 'Email failed to send.');
			return { ok: true, thread_id: res.threadId, url: res.threadId ? `${env.APP_URL}/email/${res.threadId}` : undefined };
		}
	},
	{
		name: 'reply_or_forward_email',
		description: 'Reply to or forward an inbox thread (execs and Business team).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				thread_id: { type: 'integer' },
				mode: { type: 'string', enum: ['reply', 'forward'] },
				of_message_id: { type: 'integer', description: 'Optional specific message ID in the thread' },
				to: { type: 'string' },
				cc: { type: 'string' },
				bcc: { type: 'string' },
				text: { type: 'string' },
				mark_done: { type: 'boolean', description: 'Mark thread done after sending (default true)' }
			},
			required: ['thread_id', 'to', 'text']
		},
		run: async (_env, _v, args, dispatch) => {
			const tid = n(args.thread_id);
			if (!tid) throw new Error('thread_id is required.');
			return dispatch(`/email/${tid}?/send`, {
				mode: args.mode === 'forward' ? 'forward' : 'reply',
				...(n(args.of_message_id) ? { of: n(args.of_message_id)! } : {}),
				to: s(args.to, 2000),
				cc: s(args.cc, 2000),
				bcc: s(args.bcc, 2000),
				text: s(args.text, 50_000),
				...(args.mark_done !== false ? { done: 'on' } : {})
			});
		}
	},
	{
		name: 'schedule_email',
		description: 'Schedule a new email or thread reply/forward to send later at a club-time YYYY-MM-DDTHH:MM timestamp (execs and Business team).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				thread_id: { type: 'integer', description: 'Omit to schedule a brand-new email; set to schedule a reply/forward' },
				mode: { type: 'string', enum: ['reply', 'forward'] },
				to: { type: 'string' },
				cc: { type: 'string' },
				bcc: { type: 'string' },
				audience: { type: 'string', enum: ['members', 'students'], description: 'Optional private-Bcc group for new emails: members or students' },
				all_members: { type: 'boolean', description: 'Shorthand for audience="members"' },
				subject: { type: 'string', description: 'Required for new emails' },
				text: { type: 'string' },
				send_at: { type: 'string', description: 'Club local time YYYY-MM-DDTHH:MM' }
			},
			required: ['text', 'send_at']
		},
		run: async (_env, _v, args, dispatch) => {
			const tid = n(args.thread_id);
			const path = tid ? `/email/${tid}?/schedule` : '/email/new?/schedule';
			const aud = args.audience === 'students' ? 'students' : args.audience === 'members' || args.all_members === true ? 'members' : '';
			return dispatch(path, {
				...(tid ? { mode: args.mode === 'forward' ? 'forward' : 'reply' } : { subject: s(args.subject, 500) }),
				to: s(args.to, 2000),
				cc: s(args.cc, 2000),
				bcc: s(args.bcc, 20_000),
				...(!tid && aud ? { audience: aud } : {}),
				text: s(args.text, 50_000),
				send_at: s(args.send_at, 20)
			});
		}
	},
	{
		name: 'update_inbox_thread',
		description: 'Mark an inbox thread done, reopen it, mark it unread, or cancel a scheduled message (execs and Business team).',
		allow: canRunBusiness,
		inputSchema: {
			type: 'object',
			properties: {
				thread_id: { type: 'integer' },
				action: { type: 'string', enum: ['done', 'reopen', 'unread', 'cancel'] },
				scheduled_id: { type: 'integer', description: 'Required when action is cancel' }
			},
			required: ['thread_id', 'action']
		},
		run: async (_env, _v, args, dispatch) => {
			const tid = n(args.thread_id);
			const action = s(args.action, 20);
			if (!tid || !['done', 'reopen', 'unread', 'cancel'].includes(action)) throw new Error('Invalid thread_id or action.');
			return dispatch(`/email/${tid}?/${action}`, action === 'cancel' ? { scheduled: n(args.scheduled_id) ?? '' } : {});
		}
	},
	{
		name: 'run_email_admin',
		description: 'Trigger a Hub email admin action: test (send test email to yourself), run (run daily reminders), digest (send exec digest), or invite (send sign-in invites) (execs only).',
		allow: isExec,
		inputSchema: {
			type: 'object',
			properties: { action: { type: 'string', enum: ['test', 'run', 'digest', 'invite'] } },
			required: ['action']
		},
		run: async (_env, _v, args, dispatch) => {
			const action = s(args.action, 20);
			if (!['test', 'run', 'digest', 'invite'].includes(action)) throw new Error('action must be test, run, digest, or invite.');
			return dispatch(`/email/${action}`, {});
		}
	},

	// ---------- Enforced Mid-Term Decisions ----------
	{
		name: 'list_decisions',
		description: 'List binding mid-term club and team Decisions (defaults to active enforced rules). Distinct from short-term tasks and evergreen Knowledge Base docs.',
		inputSchema: {
			type: 'object',
			properties: {
				status: { type: 'string', enum: ['active', 'proposed', 'past', 'all'], description: 'Defaults to active' },
				scope: { type: 'string', enum: ['club', 'all_leads', 'exec', 'team', 'all'] },
				team_id: { type: 'integer', description: 'Optional team ID filter' }
			}
		},
		run: async (env, v, args) => {
			const rawSt = s(args.status, 20) || 'active';
			const status = (['active', 'proposed', 'past', 'all'].includes(rawSt) ? rawSt : 'active') as 'active' | 'proposed' | 'past' | 'all';
			const rawSc = s(args.scope, 20) || 'all';
			const scope = (['club', 'all_leads', 'exec', 'team', 'all'].includes(rawSc) ? rawSc : 'all') as 'club' | 'all_leads' | 'exec' | 'team' | 'all';
			const teamId = n(args.team_id);
			const rows = await listVisibleDecisions(env.DB, v, { status, scope, teamId: teamId ?? undefined, limit: 100 });
			return rows.map((d) => ({
				id: d.id,
				title: d.title,
				rule: d.rule,
				scope: d.scope,
				team_id: d.team_id,
				team_name: d.team_name,
				status: d.status,
				owner_name: d.owner_name,
				decided_on: d.decided_on,
				review_on: d.review_on,
				vote_summary: d.vote_summary,
				decided_how: d.decided_how,
				url: `${env.APP_URL}/decisions/${d.id}`
			}));
		}
	},
	{
		name: 'get_decision',
		description: 'Get full details of a Decision, including its binding rule, rationale, majority status, and every person who supported, suggested refinements, or opposed and why.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'integer', description: 'Decision ID' } },
			required: ['id']
		},
		run: async (env, v, args) => {
			const did = n(args.id);
			if (!did) throw new Error('id is required.');
			const d = await getDecisionById(env.DB, v, did);
			if (!d) throw new Error('Decision not found.');
			const votes = await listDecisionVotes(env.DB, d.id);
			const stats = computeVoteStats(votes);
			return {
				...d,
				url: `${env.APP_URL}/decisions/${d.id}`,
				stats,
				votes: votes.map((row) => ({
					member_id: row.member_id,
					name: row.member_name,
					vote: row.vote,
					reason: row.reason,
					voted_at: row.voted_at
				}))
			};
		}
	},
	{
		name: 'create_decision',
		description: 'Propose a new binding Decision (or propose overturning an older active decision via replaces_id). President may set president_immediate=true to enforce immediately.',
		inputSchema: {
			type: 'object',
			properties: {
				title: { type: 'string' },
				rule: { type: 'string', description: 'Exact binding rule statement' },
				rationale: { type: 'string', description: 'Why this decision is needed' },
				scope: { type: 'string', enum: ['club', 'all_leads', 'exec', 'team'] },
				team_id: { type: 'integer' },
				owner_id: { type: 'integer' },
				review_on: { type: 'string', description: 'Optional YYYY-MM-DD review date' },
				replaces_id: { type: 'integer', description: 'Optional active Decision ID this proposal would overturn' },
				vote_reason: { type: 'string', description: 'Optional reason recorded on your opening Agree vote' },
				president_immediate: { type: 'boolean', description: 'President only: enforce immediately without waiting for majority vote' }
			},
			required: ['title']
		},
		run: async (env, v, args) => {
			const title = s(args.title, 200);
			if (!title) throw new Error('title is required.');
			const replacesId = n(args.replaces_id);
			if (replacesId) {
				const res = await proposeOrApplyOverturn(
					env.DB,
					v,
					replacesId,
					{
						title,
						rule: s(args.rule, 4000),
						rationale: s(args.rationale, 4000),
						reviewOn: s(args.review_on, 20),
						creatorVoteReason: s(args.vote_reason, 500),
						presidentImmediate: !!args.president_immediate
					},
					env.TIMEZONE
				);
				return { id: res.newId, status: res.status, url: `${env.APP_URL}/decisions/${res.newId}` };
			}
			const created = await createDecision(
				env.DB,
				v,
				{
					title,
					rule: s(args.rule, 4000),
					rationale: s(args.rationale, 4000),
					scope: normalizeScope(args.scope),
					teamId: n(args.team_id),
					status: args.president_immediate ? 'active' : 'proposed',
					ownerId: n(args.owner_id),
					reviewOn: s(args.review_on, 20),
					creatorVoteReason: s(args.vote_reason, 500)
				},
				env.TIMEZONE
			);
			return { ...created, url: `${env.APP_URL}/decisions/${created.id}` };
		}
	},
	{
		name: 'vote_decision',
		description: 'Record or update your Support, Refine, or Oppose vote on a Decision (written reasoning is required).',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Decision ID' },
				vote: { type: 'string', enum: ['support', 'refine', 'oppose', 'agree', 'tweak', 'disagree'] },
				reason: { type: 'string', description: 'Required reasoning explaining why you support, want to refine with extra details/nuance, or oppose' }
			},
			required: ['id', 'vote', 'reason']
		},
		run: async (env, v, args) => {
			const did = n(args.id);
			if (!did) throw new Error('id is required.');
			const stats = await castDecisionVote(env.DB, v, did, s(args.vote, 20), s(args.reason, 600));
			return { id: did, stats, url: `${env.APP_URL}/decisions/${did}` };
		}
	},
	{
		name: 'resolve_decision',
		description: 'Confirm a Proposed Decision into Active (requires majority >50% Support, or President authority; automatically supersedes replaces_id) or retire/veto a Decision.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'integer', description: 'Decision ID' },
				action: { type: 'string', enum: ['confirm', 'retire'] },
				note: { type: 'string', description: 'Optional note when retiring or vetoing' }
			},
			required: ['id', 'action']
		},
		run: async (env, v, args) => {
			const did = n(args.id);
			if (!did) throw new Error('id is required.');
			const action = s(args.action, 20);
			const updated =
				action === 'confirm'
					? await confirmDecision(env.DB, v, did, env.TIMEZONE)
					: await retireOrVetoDecision(env.DB, v, did, s(args.note, 500));
			return { id: updated.id, status: updated.status, decided_how: updated.decided_how, url: `${env.APP_URL}/decisions/${updated.id}` };
		}
	},

	// ---------- Universal Hub Action Fallback ----------
	{
		name: 'hub_post',
		description: 'Invoke any Hub POST route or SvelteKit form action (e.g. "/forms/club-needs?/submit", "/meetings/5/form") with form fields as the authenticated member.',
		inputSchema: {
			type: 'object',
			properties: {
				path: { type: 'string', description: 'Same-site route path starting with / (e.g. "/meetings/12/library-links")' },
				fields: { type: 'object', description: 'Key-value form fields to submit' }
			},
			required: ['path']
		},
		run: async (_env, _v, args, dispatch) => {
			const path = s(args.path, 500);
			if (!path.startsWith('/') || path.startsWith('//')) throw new Error('path must start with /.');
			return dispatch(path, strRecord(args.fields));
		}
	}
];

/** Tools this viewer is allowed to see and call. */
export function availableTools(v: Viewer): McpToolDef[] {
	return TOOLS.filter((t) => !t.allow || t.allow(v)).map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

export type JsonRpcRequest = {
	jsonrpc?: string;
	id?: string | number | null;
	method?: string;
	params?: Record<string, unknown>;
};

export type JsonRpcResponse = {
	jsonrpc: '2.0';
	id: string | number | null;
	result?: unknown;
	error?: { code: number; message: string };
};

const ok = (id: string | number | null, result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result });
const err = (id: string | number | null, code: number, message: string): JsonRpcResponse => ({ jsonrpc: '2.0', id, error: { code, message } });

const defaultDispatch: McpDispatch = async () => {
	throw new Error('Action dispatch is not configured in this context.');
};

/** Handles one JSON-RPC 2.0 MCP message; returns null for notifications (no id). */
export async function handleMcpMessage(
	env: Env,
	v: Viewer,
	msg: JsonRpcRequest,
	dispatch: McpDispatch = defaultDispatch
): Promise<JsonRpcResponse | null> {
	if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
		return err(null, -32600, 'Invalid JSON-RPC 2.0 request.');
	}
	const isNotification = msg.id === undefined;
	const id = msg.id ?? null;

	if (msg.method === 'notifications/initialized' || msg.method === 'notifications/cancelled') {
		return null;
	}
	if (msg.method === 'initialize') {
		return ok(id, {
			protocolVersion: MCP_PROTOCOL_VERSION,
			capabilities: { tools: { listChanged: false } },
			serverInfo: { name: 'agenticaiuw-hub', version: '1.0.0' },
			instructions: 'Connected to the Agentic AI UW Hub as the authenticated member. Every Hub UI action is available via typed tools or hub_post, enforcing your exact role and team permissions.'
		});
	}
	if (msg.method === 'ping') {
		return ok(id, {});
	}
	if (msg.method === 'tools/list') {
		return ok(id, { tools: availableTools(v) });
	}
	if (msg.method === 'tools/call') {
		const name = typeof msg.params?.name === 'string' ? msg.params.name : '';
		const rawArgs = msg.params?.arguments;
		const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {};
		const tool = TOOLS.find((t) => t.name === name);
		if (!tool || (tool.allow && !tool.allow(v))) {
			return err(id, -32602, `Unknown or unauthorized tool: ${name}`);
		}
		try {
			const data = await tool.run(env, v, args, dispatch);
			return ok(id, {
				content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
				structuredContent: data
			});
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);
			return ok(id, {
				content: [{ type: 'text', text: message }],
				isError: true
			});
		}
	}
	if (isNotification) return null;
	return err(id, -32601, `Method not found: ${msg.method}`);
}
