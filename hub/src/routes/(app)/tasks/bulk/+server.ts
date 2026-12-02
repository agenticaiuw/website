import { json, redirect } from '@sveltejs/kit';
import { isDate } from '$lib/dates';
import { canCompleteTask, canManageTask } from '$lib/perm';
import { logTask, nowIso, run, taskById } from '$lib/server/db';
import { id as parseId, list, readForm, str } from '$lib/server/form';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals: { env, viewer: v } }) => {
	const form = await readForm(request);
	const op = str(form.op, 20);
	const back = str(form.back, 300) || '/';
	const due = str(form.due_date, 20);
	const ids = [...new Set(list(form.id).map((x) => parseId(x)).filter((n): n is number => n !== null))];

	let count = 0;
	const now = nowIso();
	for (const taskId of ids) {
		const task = await taskById(env.DB, taskId);
		if (!task) continue;
		if (op === 'done' && canCompleteTask(v, task) && task.status !== 'done') {
			await run(env.DB, "UPDATE tasks SET status = 'done', board_in_progress = 0, completed_at = ? WHERE id = ?", now, task.id);
			await logTask(env.DB, task.id, v.id, 'done', '');
			count++;
		} else if (op === 'open' && canCompleteTask(v, task) && task.status !== 'open') {
			await run(env.DB, "UPDATE tasks SET status = 'open', completed_at = NULL WHERE id = ?", task.id);
			await logTask(env.DB, task.id, v.id, 'reopened', '');
			count++;
		} else if (op === 'in_progress' && canCompleteTask(v, task) && task.status === 'open') {
			await run(env.DB, 'UPDATE tasks SET board_in_progress = 1 WHERE id = ?', task.id);
			count++;
		} else if (op === 'drop' && canManageTask(v, task) && task.status !== 'dropped') {
			await run(env.DB, "UPDATE tasks SET status = 'dropped', board_in_progress = 0 WHERE id = ?", task.id);
			await logTask(env.DB, task.id, v.id, 'dropped', '');
			count++;
		} else if (op === 'due' && isDate(due) && canManageTask(v, task) && task.due_date !== due) {
			await run(env.DB, 'UPDATE tasks SET due_date = ? WHERE id = ?', due, task.id);
			await logTask(env.DB, task.id, v.id, 'due_changed', `${task.due_date} → ${due}`);
			count++;
		}
	}

	if (request.headers.get('accept')?.includes('application/json')) {
		return json({ ok: true, count });
	}
	redirect(303, back.startsWith('/') ? back : '/');
};
