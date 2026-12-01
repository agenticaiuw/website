import { error, redirect } from '@sveltejs/kit';
import { readForm, str } from '$lib/server/form';
import { loadMeeting } from '$lib/server/meeting-access';
import type { RequestHandler } from './$types';

/** Saves the meeting's Markdown notes / summary document. */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer } }) => {
	const m = await loadMeeting(env, viewer, params.id);
	if (!m) error(404, 'Not found');
	const root = `/meetings/${m.id}`;
	const form = await readForm(request);
	const raw = form.notes ?? form.body;
	if (typeof raw !== 'string') redirect(303, `${root}?error=summary#summary`);
	const notes = str(raw, 50_000);
	const db = env.DB;
	await db.batch([
		db.prepare('UPDATE meetings SET notes = ? WHERE id = ?').bind(notes, m.id),
		db.prepare('DELETE FROM meeting_summary_revisions WHERE meeting_id = ?').bind(m.id)
	]);
	redirect(303, `${root}?ok=saved#summary`);
};
