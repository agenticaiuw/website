import { error, redirect } from '@sveltejs/kit';
import { readForm, str } from '$lib/server/form';
import { loadMeeting } from '$lib/server/meeting-access';
import type { RequestHandler } from './$types';

/** Saves the meeting's Markdown agenda document. */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const path = `/meetings/${m.id}`;
	const form = await readForm(request);
	const raw = form.agenda ?? form.body ?? form.title;
	if (typeof raw !== 'string') redirect(303, `${path}?error=missing#agenda`);
	const agenda = str(raw, 50_000);
	const db = env.DB;
	await db.batch([
		db.prepare('UPDATE meetings SET agenda = ? WHERE id = ?').bind(agenda, m.id),
		db.prepare('UPDATE meeting_agenda SET removed = 1 WHERE meeting_id = ? AND removed = 0').bind(m.id)
	]);
	redirect(303, `${path}?ok=saved#agenda`);
};
