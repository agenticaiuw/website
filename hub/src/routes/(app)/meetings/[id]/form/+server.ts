import { error, json, redirect } from '@sveltejs/kit';
import { run } from '$lib/server/db';
import { list, readForm, str } from '$lib/server/form';
import { editableMeeting, formForMeeting, responsesFor, shortToken } from '$lib/server/meetings';
import type { FormQuestion } from '$lib/types';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, url, locals: { env, viewer } }) => {
	const view = url.searchParams.get('view');
	if (view === 'count') {
		const m = await editableMeeting(env, viewer, params.id);
		const f = m && (await formForMeeting(env.DB, m.id));
		if (!f) return json({ error: 'not found' }, { status: 404 });
		return json({ count: f.responses });
	}
	if (view === 'csv') {
		const data = await responsesFor(env, viewer, params.id);
		if (!data) error(404, 'Not found');
		const { m, f, questions, rows } = data;
		const cell = (s: string) => `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
		const lines = [['Name', 'Email', ...questions.map((q) => q.label), 'Sent'], ...rows.map((r) => [r.name, r.email, ...questions.map((q) => r.a[q.id] ?? ''), r.updated_at])].map((c) => c.map(cell).join(','));
		const filename = `${m.date} ${m.title} ${f.title}`.replace(/[^\w -]+/g, '').trim() + '.csv';
		return new Response(lines.join('\r\n') + '\r\n', { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` } });
	}
	const m = await editableMeeting(env, viewer, params.id);
	if (!m) error(404, 'Not found');
	redirect(303, `/meetings/${m.id}?view=form`);
};

export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const m = await editableMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const form = await readForm(request);
	const title = str(form.title, 100);
	if (!title) redirect(303, `/meetings/${m.id}?view=form&error=missing#form`);
	const ids = list(form.qid), kinds = list(form.qkind);
	const questions: FormQuestion[] = list(form.qlabel)
		.map((label, i) => ({ id: /^q[a-z0-9]+$/.test(ids[i] ?? '') ? ids[i] : `q${shortToken()}`, label: label.trim().slice(0, 300), kind: kinds[i] === 'rating' ? ('rating' as const) : ('text' as const) }))
		.filter((q) => q.label)
		.slice(0, 20);
	const existing = await formForMeeting(env.DB, m.id);
	if (existing) await run(env.DB, 'UPDATE forms SET title = ?, questions = ?, closed = ? WHERE id = ?', title, JSON.stringify(questions), str(form.closed) === '1' ? 1 : 0, existing.id);
	else await run(env.DB, 'INSERT INTO forms (meeting_id, token, title, questions, created_by) VALUES (?, ?, ?, ?, ?)', m.id, shortToken(), title, JSON.stringify(questions), v.id);
	redirect(303, `/meetings/${m.id}?view=form&ok=saved#form`);
};
