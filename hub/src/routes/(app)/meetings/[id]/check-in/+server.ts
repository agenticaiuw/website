import { error, redirect } from '@sveltejs/kit';
import { safeRedirect } from '$lib/server/auth';
import { MEETING_EXPECTED, run } from '$lib/server/db';
import { readForm, str, withNotice } from '$lib/server/form';
import { meetingTiming } from '$lib/server/meeting-content';
import { loadMeeting } from '$lib/server/meeting-access';
import type { RequestHandler } from './$types';

/** Members mark themselves here or partly here while a meeting is on. `back` is the page they did it from. */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const form = await readForm(request);
	const status = str(form.status);
	const timing = meetingTiming(m, env.TIMEZONE);
	const path = `/meetings/${m.id}`;
	const back = str(form.back) ? safeRedirect(str(form.back)) : null;
	if (!timing.started || timing.ended || (status !== 'present' && status !== 'late')) redirect(303, withNotice(back ?? path, 'error', 'forbidden'));
	const result = await run(
		env.DB,
		`INSERT INTO attendance (meeting_id, member_id, status, self_report)
	 SELECT ?1, mb.id, ?4, 1 FROM members mb WHERE mb.id = ?3 AND mb.active = 1
	 AND (?2 = 'event' OR ${MEETING_EXPECTED})
	 ON CONFLICT(meeting_id, member_id) DO UPDATE SET status = excluded.status
	 WHERE attendance.self_report = 1`,
		m.id,
		m.kind,
		v.id,
		status
	);
	const to = back ?? `${path}?view=attendance`;
	redirect(303, result.meta.changes ? withNotice(to, 'ok', 'attendance') : withNotice(to, 'error', 'forbidden'));
};
