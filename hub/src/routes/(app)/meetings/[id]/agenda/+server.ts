import { error, json, redirect } from '@sveltejs/kit';
import { isRichHtml, sanitizeDocHtml } from '$lib/doc-html';
import { all, nowIso, run } from '$lib/server/db';
import { id, readForm, str } from '$lib/server/form';
import { loadMeeting } from '$lib/server/meeting-access';
import { agendaWrites, type ChecklistRow, type DecisionRow } from '$lib/server/meeting-agenda';
import type { RequestHandler } from './$types';

const ids = (v: unknown) =>
	str(v, 20_000)
		.split(',')
		.map(Number)
		.filter((n) => Number.isInteger(n) && n > 0);

/**
 * Saves the meeting's agenda, or adds one line to it. The text is the whole document: the agenda's own
 * Markdown, plus its checklist and decisions as lines under Checklist and Decisions headings, which are
 * saved to their own records (see agendaWrites).
 */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const path = `/meetings/${m.id}`;
	const form = await readForm(request);
	const db = env.DB;
	const raw = form.agenda ?? form.body;
	if (typeof raw !== 'string') {
		// A title on its own is one more line for the agenda (the MCP's add_meeting_agenda or slash command): what's there stays.
		const wantsJson = request.headers.get('accept')?.includes('application/json');
		const title = str(form.title, 400);
		if (!title) {
			if (wantsJson) return json({ error: 'missing' }, { status: 400 });
			redirect(303, `${path}?error=missing#agenda`);
		}
		const minutes = id(form.duration);
		const line = `- ${title}${minutes ? ` (~${minutes} min)` : ''}`;
		await run(db, 'UPDATE meetings SET agenda = ? WHERE id = ?', [m.agenda.trim(), line].filter(Boolean).join('\n').slice(0, 50_000), m.id);
		if (wantsJson) return json({ ok: true, line, href: path });
		redirect(303, `${path}?ok=saved#agenda`);
	}
	const trimmedRaw = raw.slice(0, 80_000).trim();
	if (isRichHtml(trimmedRaw)) {
		const cleanHtml = sanitizeDocHtml(trimmedRaw).slice(0, 80_000);
		const stmts = [
			db.prepare('UPDATE meetings SET agenda = ? WHERE id = ?').bind(cleanHtml, m.id),
			db.prepare('UPDATE meeting_agenda SET removed = 1 WHERE meeting_id = ? AND removed = 0').bind(m.id)
		];
		if (form.unified_notes === '1') {
			stmts.push(db.prepare("UPDATE meetings SET notes = '' WHERE id = ?").bind(m.id));
		}
		await db.batch(stmts);
		if (request.headers.get('accept')?.includes('application/json')) return json({ ok: true });
		redirect(303, `${path}?ok=saved#agenda`);
	}
	const [checklist, decisions] = await Promise.all([
		all<ChecklistRow>(db, 'SELECT id, title, done FROM meeting_checklist WHERE meeting_id = ? ORDER BY sort, id', m.id),
		all<DecisionRow>(db, "SELECT id, question, summary, decided_by FROM meeting_decisions WHERE meeting_id = ? ORDER BY summary != '', id", m.id)
	]);
	const { writes } = agendaWrites({
		meetingId: m.id,
		viewerId: v.id,
		text: raw.slice(0, 80_000),
		// The editor says what it opened with, so only what the person changed is written.
		opened: typeof form.base === 'string' ? { base: form.base, checklistIds: ids(form.checklist_ids), decisionIds: ids(form.decision_ids) } : undefined,
		checklist,
		decisions,
		now: nowIso()
	});
	if (form.unified_notes === '1') {
		writes.push({ sql: "UPDATE meetings SET notes = '' WHERE id = ?", params: [m.id] });
	}
	await db.batch(writes.map((w) => db.prepare(w.sql).bind(...w.params)));
	if (request.headers.get('accept')?.includes('application/json')) return json({ ok: true });
	redirect(303, `${path}?ok=saved#agenda`);
};
