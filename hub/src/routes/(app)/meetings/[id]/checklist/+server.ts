import { error, json, redirect } from '@sveltejs/kit';
import { nowIso, run } from '$lib/server/db';
import { id, readForm, str } from '$lib/server/form';
import { loadMeeting } from '$lib/server/meeting-access';
import type { RequestHandler } from './$types';

/** Manage the in-meeting checklist (items to achieve or decide during the meeting). */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const wantsJson = request.headers.get('accept')?.includes('application/json') ?? false;
	const root = `/meetings/${m.id}`;
	const done = () => (wantsJson ? json({ ok: true }) : redirect(303, `${root}#checklist`));
	const form = await readForm(request);
	const op = str(form.op, 20) || 'add';
	const db = env.DB;

	if (op === 'toggle') {
		const itemId = id(str(form.item_id));
		if (itemId) {
			await run(db, 'UPDATE meeting_checklist SET done = CASE WHEN done = 0 THEN 1 ELSE 0 END WHERE id = ? AND meeting_id = ?', itemId, m.id);
		}
		return done();
	}

	if (op === 'edit') {
		const itemId = id(str(form.item_id));
		const title = str(form.title, 300);
		if (itemId && title) {
			await run(db, 'UPDATE meeting_checklist SET title = ? WHERE id = ? AND meeting_id = ?', title, itemId, m.id);
		}
		return done();
	}

	if (op === 'delete') {
		const itemId = id(str(form.item_id));
		if (itemId) {
			await run(db, 'DELETE FROM meeting_checklist WHERE id = ? AND meeting_id = ?', itemId, m.id);
		}
		return done();
	}

	const title = str(form.title, 300);
	if (!title) return wantsJson ? json({ ok: false, error: 'missing' }, { status: 400 }) : redirect(303, `${root}?error=missing#checklist`);
	await run(
		db,
		`INSERT INTO meeting_checklist (meeting_id, title, done, sort, created_by, created_at)
		 VALUES (?1, ?2, 0, COALESCE((SELECT MAX(sort) + 1 FROM meeting_checklist WHERE meeting_id = ?1), 1), ?3, ?4)`,
		m.id,
		title,
		v.id,
		nowIso()
	);
	return done();
};
