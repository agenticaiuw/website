import { error, json, redirect } from '@sveltejs/kit';
import { first, nowIso, run } from '$lib/server/db';
import { id, readForm, str } from '$lib/server/form';
import { commitRevision } from '$lib/server/kb-commits';
import { canEdit, latestVersion, type Audience } from '$lib/server/knowledge';
import { loadMeeting } from '$lib/server/meeting-access';
import type { RequestHandler } from './$types';

type KbPage = { id: number; slug: string; title: string; team_id: number | null; audience: Audience };

/**
 * A meeting's decisions. Each one can start as the question to decide (written before the meeting)
 * and get what was decided later, or be written down in one go. Nothing but some text is required:
 * the Knowledge base page is optional.
 */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const wantsJson = request.headers.get('accept')?.includes('application/json') ?? false;
	const root = `/meetings/${m.id}`;
	const done = () => (wantsJson ? json({ ok: true }) : redirect(303, `${root}#decisions`));
	const missing = () => (wantsJson ? json({ ok: false, error: 'missing' }, { status: 400 }) : redirect(303, `${root}?error=missing#decisions`));
	const form = await readForm(request);
	const op = str(form.op, 20) || 'add';
	const db = env.DB;

	const kbPage = (slug: string) =>
		slug ? first<KbPage>(db, "SELECT id, slug, title, team_id, audience FROM kb_pages WHERE slug = ? AND removed_at = ''", slug) : Promise.resolve(null);

	/** Add the decision to its Knowledge base page, under a Decisions heading, if the person may edit that page. */
	async function appendTo(page: KbPage, question: string, summary: string) {
		if (!(await canEdit(db, v, page))) return;
		const latest = await latestVersion(db, page.id);
		const prev = (latest?.body ?? '').trimEnd();
		const line = `- **${m!.date}** ([${m!.title}](/meetings/${m!.id}#decisions)): ${question ? `*${question}* ` : ''}${summary}`;
		const nextBody = /^##\s+Decisions\b/im.test(prev) ? `${prev}\n${line}\n` : `${prev ? `${prev}\n\n` : ''}## Decisions\n${line}\n`;
		await commitRevision(db, env.APP_SECRET, {
			pageId: page.id,
			body: nextBody,
			editedBy: v.id,
			note: `Decision from ${m!.title} (${m!.date})`,
			expectedLatestId: latest?.id ?? 0
		}).catch(() => null);
	}

	if (op === 'delete') {
		const decId = id(str(form.decision_id));
		if (decId) {
			await run(db, 'DELETE FROM meeting_decisions WHERE id = ? AND meeting_id = ?', decId, m.id);
		}
		return done();
	}

	if (op === 'edit') {
		const decId = id(str(form.decision_id));
		const row = decId
			? await first<{ question: string; summary: string; kb_slug: string; decided_by: number | null }>(
					db,
					'SELECT question, summary, kb_slug, decided_by FROM meeting_decisions WHERE id = ? AND meeting_id = ?',
					decId,
					m.id
				)
			: null;
		if (!row) return done();
		// A field that isn't sent keeps what it had, so a form can change just the question or just the decision.
		const question = form.question === undefined ? row.question : str(form.question, 2000);
		const summary = form.summary === undefined ? row.summary : str(form.summary, 2000);
		if (!question && !summary) return missing();
		const page = await kbPage(form.kb_slug === undefined ? row.kb_slug : str(form.kb_slug, 120));
		// Writing the decision for the first time is when it is made; clearing it makes the question open again.
		const firstRecorded = !row.summary && !!summary;
		const decidedBy = !summary ? null : firstRecorded ? v.id : row.decided_by;
		if (firstRecorded && page && str(form.append_kb) === '1') await appendTo(page, question, summary);
		await run(
			db,
			'UPDATE meeting_decisions SET question = ?, summary = ?, kb_slug = ?, kb_title = ?, decided_by = ? WHERE id = ? AND meeting_id = ?',
			question,
			summary,
			page?.slug ?? '',
			page?.title ?? '',
			decidedBy,
			decId,
			m.id
		);
		return done();
	}

	const question = str(form.question, 2000);
	const summary = str(form.summary, 2000);
	if (!question && !summary) return missing();
	const page = await kbPage(str(form.kb_slug, 120));
	if (summary && page && str(form.append_kb) === '1') await appendTo(page, question, summary);
	await run(
		db,
		`INSERT INTO meeting_decisions (meeting_id, question, summary, kb_slug, kb_title, decided_by, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		m.id,
		question,
		summary,
		page?.slug ?? '',
		page?.title ?? '',
		summary ? v.id : null,
		nowIso()
	);
	return done();
};
