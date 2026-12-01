import { error, redirect } from '@sveltejs/kit';
import { first } from '$lib/server/db';
import { id, readForm, str } from '$lib/server/form';
import { commitRevision } from '$lib/server/kb-commits';
import { canEdit, createPage, latestVersion, pageBySlug, teamPage } from '$lib/server/knowledge';
import { isExec } from '$lib/perm';
import { canManagePage } from '$lib/server/teams';
import { readProof } from '$lib/server/passkeys';
import type { RequestHandler } from './$types';

/** Ensures the team has a KB page and redirects directly to its dedicated editor. */
export const GET: RequestHandler = async ({ params, locals: { env, viewer: v } }) => {
	const teamId = id(params.id);
	const team = teamId ? await first<{ id: number; name: string; kind: 'exec' | 'project'; archived: number }>(env.DB, 'SELECT id, name, kind, archived FROM teams WHERE id = ?', teamId) : null;
	if (!team || team.archived || (team.kind === 'exec' && !isExec(v))) error(404, 'Not found');
	let page = await teamPage(env.DB, team.id);
	const allowed = page ? await canEdit(env.DB, v, page) : isExec(v) || v.leadOf.has(team.id) || (await canManagePage(env.DB, v, team.id));
	if (!allowed) redirect(303, `/teams/${team.id}?tab=docs&error=forbidden`);
	if (!page) {
		const slug = await createPage(env.DB, v, { title: team.name, area: 'Teams', audience: team.kind === 'exec' ? 'execs' : 'members', team_id: team.id });
		page = await pageBySlug(env.DB, slug);
	}
	if (!page) error(500, 'Could not create team document');
	redirect(303, `/handbook/${page.slug}?edit`);
};

/** Commits an update to a team's knowledge base / context document right from the team page (signed by the author's passkey when they have one). */
export const POST: RequestHandler = async ({ params, request, url, locals: { env, viewer: v } }) => {
	const teamId = id(params.id);
	const team = teamId ? await first<{ id: number; name: string; kind: 'exec' | 'project'; archived: number }>(env.DB, 'SELECT id, name, kind, archived FROM teams WHERE id = ?', teamId) : null;
	if (!team || team.archived || (team.kind === 'exec' && !isExec(v))) error(404, 'Not found');
	let page = await teamPage(env.DB, team.id);
	const allowed = page ? await canEdit(env.DB, v, page) : isExec(v) || v.leadOf.has(team.id) || (await canManagePage(env.DB, v, team.id));
	if (!allowed) redirect(303, `/teams/${team.id}?tab=docs&error=forbidden`);
	if (!page) {
		const slug = await createPage(env.DB, v, { title: team.name, area: 'Teams', audience: team.kind === 'exec' ? 'execs' : 'members', team_id: team.id });
		page = await pageBySlug(env.DB, slug);
	}
	if (!page) error(500, 'Could not create team document');
	const form = await readForm(request);
	const body = str(form.body, 100000).replace(/\r\n/g, '\n').trim();
	const note = str(form.note, 200).trim();
	const base = id(form.base) ?? 0;
	const latest = await latestVersion(env.DB, page.id);
	if ((latest?.id ?? 0) !== base) redirect(303, `/teams/${team.id}?tab=docs&edit=1&error=stale`);
	if ((latest?.body ?? '') === body) redirect(303, `/teams/${team.id}?tab=docs&ok=site-unchanged`);
	const saved = await commitRevision(
		env.DB,
		env.APP_SECRET,
		{ pageId: page.id, body, editedBy: v.id, note, expectedLatestId: latest?.id ?? 0 },
		readProof(form),
		url.origin
	);
	if (!saved.ok) redirect(303, `/teams/${team.id}?tab=docs&edit=1&error=${saved.reason}`);
	redirect(303, `/teams/${team.id}?tab=docs&ok=${saved.signed ? 'signed' : 'saved'}`);
};
