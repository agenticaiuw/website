import { error, json, redirect } from '@sveltejs/kit';
import { isRichHtml, sanitizeDocHtml } from '$lib/doc-html';
import { canEditMeeting } from '$lib/perm';
import { run } from '$lib/server/db';
import { readForm, str, withNotice } from '$lib/server/form';
import { meetingTiming } from '$lib/server/meeting-content';
import { loadMeeting } from '$lib/server/meeting-access';
import type { RequestHandler } from './$types';

/** Saves a written update for a meeting. An empty body removes it. */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const back = `/meetings/${m.id}`;
	const wantsJson = request.headers.get('accept')?.includes('application/json');
	const canEdit = canEditMeeting(v, m);
	if ((m.all_leads && v.role !== 'exec' && !v.leadOf.size) || (meetingTiming(m, env.TIMEZONE).ended && !canEdit)) {
		if (wantsJson) return json({ error: 'forbidden' }, { status: 403 });
		redirect(303, withNotice(back, 'error', 'forbidden'));
	}
	const form = await readForm(request);
	const parsedId = Number(form.member_id);
	const requestedId = Number.isInteger(parsedId) && parsedId > 0 ? parsedId : null;
	const targetId = requestedId && canEdit ? requestedId : v.id;
	const rawBody = str(form.body, 15_000);
	const body = isRichHtml(rawBody) ? sanitizeDocHtml(rawBody).slice(0, 15_000) : rawBody;
	if (body)
		await run(
			env.DB,
			`INSERT INTO meeting_updates (meeting_id, member_id, body) VALUES (?, ?, ?)
			 ON CONFLICT (meeting_id, member_id) DO UPDATE SET body = excluded.body, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
			m.id,
			targetId,
			body
		);
	else await run(env.DB, 'DELETE FROM meeting_updates WHERE meeting_id = ? AND member_id = ?', m.id, targetId);
	if (wantsJson) return json({ ok: true });
	redirect(303, withNotice(back, 'ok', 'update-saved') + '#updates');
};
