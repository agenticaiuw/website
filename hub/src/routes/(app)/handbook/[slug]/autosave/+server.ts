import { error, json } from '@sveltejs/kit';
import { first, nowIso } from '$lib/server/db';
import { commitRevision } from '$lib/server/kb-commits';
import { canEdit, canRead, latestVersion, pageBySlug } from '$lib/server/knowledge';
import { repeatedSource } from '$lib/server/knowledge-duplicates';
import { isExec } from '$lib/perm';
import type { RequestHandler } from './$types';

/**
 * Background autosave for the Handbook Markdown editor.
 * Persists a real revision in kb_versions so edits are never lost even if the user
 * closes the tab or forgets to click Save.
 */
export const POST: RequestHandler = async ({ params, request, url, locals: { env, viewer: v } }) => {
	const db = env.DB;
	const page = await pageBySlug(db, params.slug);
	if (!page || !canRead(v, page)) error(404, 'Not found');
	if (page.team_id && !(await first(db, "SELECT 1 FROM teams WHERE id = ? AND archived = 0 AND (kind != 'exec' OR ?)", page.team_id, isExec(v) ? 1 : 0))) {
		error(404, 'Not found');
	}
	if (!(await canEdit(db, v, page))) return json({ ok: false, error: 'forbidden' }, { status: 403 });

	let payload: { body?: unknown; base?: unknown; note?: unknown };
	try {
		payload = (await request.json()) as { body?: unknown; base?: unknown; note?: unknown };
	} catch {
		return json({ ok: false, error: 'invalid' }, { status: 400 });
	}

	const body = typeof payload.body === 'string' ? payload.body.slice(0, 100000).replace(/\r\n/g, '\n').trim() : '';
	const note = typeof payload.note === 'string' ? payload.note.trim().slice(0, 200) : '';
	const base = Number(payload.base ?? 0);
	const latest = await latestVersion(db, page.id);
	const latestId = latest?.id ?? 0;

	if (Number.isInteger(base) && base !== latestId) {
		return json({ ok: false, error: 'stale', latestId }, { status: 409 });
	}
	if ((latest?.body ?? '') === body) {
		return json({ ok: true, unchanged: true, latestId });
	}

	const duplicate = await repeatedSource(db, page.slug, null, latest?.body, body, isExec(v), { ignoreTeamId: page.team_id });
	if (duplicate) {
		return json({ ok: false, error: 'duplicate', duplicate, latestId }, { status: 400 });
	}

	const saved = await commitRevision(
		db,
		env.APP_SECRET,
		{ pageId: page.id, body, editedBy: v.id, note: note || 'Autosaved', expectedLatestId: latestId },
		null,
		url.origin
	);
	if (!saved.ok) {
		return json({ ok: false, error: saved.reason, latestId }, { status: saved.reason === 'stale' ? 409 : 400 });
	}
	return json({ ok: true, latestId: saved.versionId, savedAt: nowIso() });
};
