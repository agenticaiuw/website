import { error, json } from '@sveltejs/kit';
import { first, nowIso } from '$lib/server/db';
import { id, str } from '$lib/server/form';
import { computeCommitHash, latestCommit } from '$lib/server/kb-commits';
import { latestStructureCommit, structureCommitInput, structureHash } from '$lib/server/kb-structure';
import { canEdit, canRead, createPage, pageBySlug, teamPage, type KbPage } from '$lib/server/knowledge';
import { memberPasskeys } from '$lib/server/passkeys';
import { canManagePage } from '$lib/server/teams';
import { isExec } from '$lib/perm';
import type { RequestHandler } from './$types';

/**
 * Step 1 of a signed save. Works out the exact commit the save will make (parent hash, time,
 * author, note, text) and returns its hash for the member's device to sign. Nothing is saved here;
 * the form then posts as usual with the signature attached, and the save checks it against the same hash.
 */
export const POST: RequestHandler = async ({ request, locals: { env, viewer: v } }) => {
	const db = env.DB;
	const input = (await request.json().catch(() => ({}))) as Record<string, unknown>;
	const kind = str(input.kind);
	const keys = (await memberPasskeys(db, v.id)).filter((k) => !k.revoked_at).map((k) => k.id);
	const signedAt = nowIso();
	const base = Number(input.base ?? 0) || 0;
	const stale = () => json({ stale: true }, { status: 409 });

	if (kind === 'structure') {
		if (!isExec(v)) error(403, 'Forbidden');
		const c = structureCommitInput(str(input.json, 500_000), str(input.note, 200));
		if ('error' in c) return json({ error: c.error }, { status: 400 });
		const latest = await latestStructureCommit(db);
		if ((latest?.id ?? 0) !== base) return stale();
		const commitHash = await structureHash({ parentHash: latest?.commit_hash ?? '', editedBy: v.id, editedAt: signedAt, note: c.note, body: c.canonical });
		return json({ signedAt, commitHash, credentials: keys });
	}

	let page: KbPage | null = null;
	if (kind === 'team') {
		const teamId = id(input.teamId);
		const team = teamId ? await first<{ id: number; name: string; kind: 'exec' | 'project'; archived: number }>(db, 'SELECT id, name, kind, archived FROM teams WHERE id = ?', teamId) : null;
		if (!team || team.archived || (team.kind === 'exec' && !isExec(v))) error(404, 'Not found');
		page = await teamPage(db, team.id);
		const allowed = page ? await canEdit(db, v, page) : isExec(v) || v.leadOf.has(team.id) || (await canManagePage(db, v, team.id));
		if (!allowed) error(403, 'Forbidden');
		if (!page) page = await pageBySlug(db, await createPage(db, v, { title: team.name, area: 'Teams', audience: team.kind === 'exec' ? 'execs' : 'members', team_id: team.id }));
	} else if (kind === 'page') {
		const pageId = id(input.pageId);
		page = pageId ? await first<KbPage>(db, "SELECT id, slug, title, area, team_id, audience, sort FROM kb_pages WHERE id = ? AND removed_at = ''", pageId) : null;
		if (!page || !canRead(v, page)) error(404, 'Not found');
		if (!(await canEdit(db, v, page))) error(403, 'Forbidden');
	} else {
		error(400, 'Unknown kind');
	}
	if (!page) error(500, 'No page');
	// Same clean-up the save does, so both sides hash the same text.
	const body = str(input.body, 100000).replace(/\r\n/g, '\n').trim();
	const note = str(input.note, 200);
	const latest = await latestCommit(db, page.id);
	if ((latest?.id ?? 0) !== base) return stale();
	const commitHash = await computeCommitHash({ pageId: page.id, parentHash: latest?.commit_hash ?? '', editedBy: v.id, editedAt: signedAt, note, body });
	return json({ signedAt, commitHash, credentials: keys });
};
