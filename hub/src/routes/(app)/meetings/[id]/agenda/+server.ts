import { error, redirect } from '@sveltejs/kit';
import { run } from '$lib/server/db';
import { id, readForm, str } from '$lib/server/form';
import { loadMeeting } from '$lib/server/meeting-access';
import type { RequestHandler } from './$types';

/** Saves the meeting's Markdown agenda document, or adds one line to it. */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const path = `/meetings/${m.id}`;
	const form = await readForm(request);
	const db = env.DB;
	const raw = form.agenda ?? form.body;
	if (typeof raw !== 'string') {
		// A title on its own is one more line for the agenda (the MCP's add_meeting_agenda): what's there stays.
		const title = str(form.title, 200);
		if (!title) redirect(303, `${path}?error=missing#agenda`);
		const minutes = id(form.duration);
		const line = `- ${title}${minutes ? ` (~${minutes} min)` : ''}`;
		await run(db, 'UPDATE meetings SET agenda = ? WHERE id = ?', [m.agenda.trim(), line].filter(Boolean).join('\n').slice(0, 50_000), m.id);
		redirect(303, `${path}?ok=saved#agenda`);
	}
	const agenda = str(raw, 50_000);
	await db.batch([
		db.prepare('UPDATE meetings SET agenda = ? WHERE id = ?').bind(agenda, m.id),
		db.prepare('UPDATE meeting_agenda SET removed = 1 WHERE meeting_id = ? AND removed = 0').bind(m.id)
	]);
	redirect(303, `${path}?ok=saved#agenda`);
};
