import { error, redirect } from '@sveltejs/kit';
import { STATUSES } from '$lib/meetings';
import { canTakeAttendance } from '$lib/perm';
import { id, readForm, str } from '$lib/server/form';
import { loadMeeting } from '$lib/server/meeting-access';
import type { AttendanceStatus } from '$lib/types';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	if (!canTakeAttendance(v, m)) error(403, 'Only the meeting host can take attendance.');
	const form = await readForm(request);
	const valid = new Set(STATUSES.map(([s]) => s));
	const stmts: D1PreparedStatement[] = [];
	const upsert = (memberId: number, status: string) =>
		env.DB.prepare('INSERT INTO attendance (meeting_id, member_id, status) SELECT ?1, ?2, ?3 WHERE ?4 = 0 OR ?2 IN (SELECT member_id FROM all_lead_attendees) ON CONFLICT(meeting_id, member_id) DO UPDATE SET status = excluded.status, self_report = 0').bind(m.id, memberId, status, m.all_leads);
	for (const [key, value] of Object.entries(form)) {
		const memberId = key.startsWith('att_') ? id(key.slice(4)) : null;
		const status = str(value);
		if (memberId && valid.has(status as AttendanceStatus)) stmts.push(upsert(memberId, status));
	}
	const added = id(form.add);
	if (added) stmts.push(upsert(added, 'present'));
	if (stmts.length) await env.DB.batch(stmts);
	redirect(303, `/meetings/${m.id}?view=attendance&ok=attendance`);
};
