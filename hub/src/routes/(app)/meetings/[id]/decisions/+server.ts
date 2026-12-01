import { error, json, redirect } from '@sveltejs/kit';
import { first, nowIso, run } from '$lib/server/db';
import { id, readForm, str } from '$lib/server/form';
import { commitRevision } from '$lib/server/kb-commits';
import { canEdit, latestVersion } from '$lib/server/knowledge';
import { loadMeeting } from '$lib/server/meeting-access';
import type { Audience } from '$lib/types';
import type { RequestHandler } from './$types';

/** Record, edit, or delete a meeting decision linked directly to a Knowledge base page. */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const m = await loadMeeting(env, v, params.id);
	if (!m) error(404, 'Not found');
	const wantsJson = request.headers.get('accept')?.includes('application/json') ?? false;
	const root = `/meetings/${m.id}`;
	const done = () => (wantsJson ? json({ ok: true }) : redirect(303, `${root}#decisions`));
	const form = await readForm(request);
	const op = str(form.op, 20) || 'add';
	const db = env.DB;

	if (op === 'delete') {
		const decId = id(str(form.decision_id));
		if (decId) {
			await run(db, 'DELETE FROM meeting_decisions WHERE id = ? AND meeting_id = ?', decId, m.id);
		}
		return done();
	}

	if (op === 'edit') {
		const decId = id(str(form.decision_id));
		const summary = str(form.summary, 2000);
		const kbSlug = str(form.kb_slug, 120);
		if (decId && summary) {
			let resolvedSlug = '';
			let resolvedTitle = '';
			if (kbSlug) {
				const page = await first<{ slug: string; title: string }>(
					db,
					"SELECT slug, title FROM kb_pages WHERE slug = ? AND removed_at = ''",
					kbSlug
				);
				if (page) {
					resolvedSlug = page.slug;
					resolvedTitle = page.title;
				}
			}
			await run(
				db,
				'UPDATE meeting_decisions SET summary = ?, kb_slug = ?, kb_title = ? WHERE id = ? AND meeting_id = ?',
				summary,
				resolvedSlug,
				resolvedTitle,
				decId,
				m.id
			);
		}
		return done();
	}

	const summary = str(form.summary, 2000);
	if (!summary) return wantsJson ? json({ ok: false, error: 'missing' }, { status: 400 }) : redirect(303, `${root}?error=missing#decisions`);
	const kbSlug = str(form.kb_slug, 120);
	const appendKb = str(form.append_kb) === '1';

	let resolvedSlug = '';
	let resolvedTitle = '';
	if (kbSlug) {
		const page = await first<{ id: number; slug: string; title: string; team_id: number | null; audience: Audience }>(
			db,
			"SELECT id, slug, title, team_id, audience FROM kb_pages WHERE slug = ? AND removed_at = ''",
			kbSlug
		);
		if (page) {
			resolvedSlug = page.slug;
			resolvedTitle = page.title;
			if (appendKb && (await canEdit(db, v, page))) {
				const latest = await latestVersion(db, page.id);
				const prev = (latest?.body ?? '').trimEnd();
				const line = `- **${m.date}** ([${m.title}](/meetings/${m.id}#decisions)): ${summary}`;
				const nextBody = /^##\s+Decisions\b/im.test(prev)
					? `${prev}\n${line}\n`
					: `${prev ? `${prev}\n\n` : ''}## Decisions\n${line}\n`;
				await commitRevision(db, env.APP_SECRET, {
					pageId: page.id,
					body: nextBody,
					editedBy: v.id,
					note: `Decision from ${m.title} (${m.date})`,
					expectedLatestId: latest?.id ?? 0
				}).catch(() => null);
			}
		}
	}

	await run(
		db,
		`INSERT INTO meeting_decisions (meeting_id, summary, kb_slug, kb_title, decided_by, created_at)
		 VALUES (?, ?, ?, ?, ?, ?)`,
		m.id,
		summary,
		resolvedSlug,
		resolvedTitle,
		v.id,
		nowIso()
	);
	return done();
};
