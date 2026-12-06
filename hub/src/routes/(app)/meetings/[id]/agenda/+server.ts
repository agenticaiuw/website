import { error, json, redirect } from '@sveltejs/kit';
import { extractEmbeddedBlocks, isRichHtml, preserveEmbeddedBlocks, sanitizeDocHtml } from '$lib/doc-html';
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
		let cleanHtml = sanitizeDocHtml(trimmedRaw).slice(0, 80_000);
		// Protect embedded Ask/Decision blocks from being silently wiped by a concurrent collaborator's stale agenda save.
		const prevHtml = m.agenda || '';
		const prevBlocks = extractEmbeddedBlocks(prevHtml);
		if (prevBlocks.length > 0) {
			const incomingKeys = new Set(extractEmbeddedBlocks(cleanHtml).map((b) => b.key));
			const missing = prevBlocks.filter((b) => !incomingKeys.has(b.key));
			if (missing.length > 0) {
				const hasSeen = typeof form.seen_blocks === 'string';
				const seenSet = new Set(str(form.seen_blocks, 5000).split(',').filter(Boolean));
				const removedSet = new Set(str(form.removed_blocks, 5000).split(',').filter(Boolean));
				const keepKeys = new Set<string>();
				const legacyCheck: typeof missing = [];
				for (const blk of missing) {
					if (removedSet.has(blk.key)) continue;
					if (hasSeen) {
						if (!seenSet.has(blk.key)) keepKeys.add(blk.key);
					} else {
						legacyCheck.push(blk);
					}
				}
				if (legacyCheck.length > 0) {
					// Old/unrefreshed client without seen_blocks: preserve blocks created by someone else or within the last 10 minutes.
					const cutoffMs = Date.now() - 10 * 60_000;
					const askIds = legacyCheck.filter((b) => b.kind === 'ask').map((b) => b.id);
					const decIds = legacyCheck.filter((b) => b.kind === 'decision').map((b) => b.id);
					const [askRows, decRows] = await Promise.all([
						askIds.length
							? all<{ id: number; created_by: number | null; created_at: string }>(
									db,
									`SELECT id, created_by, created_at FROM meeting_rounds WHERE meeting_id = ? AND id IN (${askIds.map(() => '?').join(',')})`,
									m.id,
									...askIds
								).catch(() => [])
							: Promise.resolve([]),
						decIds.length
							? all<{ id: number; proposed_by: number | null; created_at: string }>(
									db,
									`SELECT id, proposed_by, created_at FROM club_decisions WHERE id IN (${decIds.map(() => '?').join(',')})`,
									...decIds
								).catch(() => [])
							: Promise.resolve([])
					]);
					for (const r of askRows) {
						const createdMs = Date.parse(r.created_at);
						if ((r.created_by && r.created_by !== v.id) || (Number.isFinite(createdMs) && createdMs >= cutoffMs)) {
							keepKeys.add(`ask:${r.id}`);
						}
					}
					for (const d of decRows) {
						const createdMs = Date.parse(d.created_at);
						if ((d.proposed_by && d.proposed_by !== v.id) || (Number.isFinite(createdMs) && createdMs >= cutoffMs)) {
							keepKeys.add(`decision:${d.id}`);
						}
					}
				}
				if (keepKeys.size > 0) {
					cleanHtml = sanitizeDocHtml(preserveEmbeddedBlocks(prevHtml, cleanHtml, keepKeys)).slice(0, 80_000);
				}
			}
		}
		const stmts = [
			db.prepare('UPDATE meetings SET agenda = ? WHERE id = ?').bind(cleanHtml, m.id),
			db.prepare('UPDATE meeting_agenda SET removed = 1 WHERE meeting_id = ? AND removed = 0').bind(m.id)
		];
		if (form.unified_notes === '1') {
			stmts.push(db.prepare("UPDATE meetings SET notes = '' WHERE id = ?").bind(m.id));
		}
		await db.batch(stmts);
		if (request.headers.get('accept')?.includes('application/json')) return json({ ok: true, agenda: cleanHtml });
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
