import { error } from '@sveltejs/kit';
import { isExec } from '$lib/perm';
import { fillLive, hasLive } from '$lib/live';
import { first } from '$lib/server/db';
import { id } from '$lib/server/form';
import { canRead, latestVersion, slugify, teamPage } from '$lib/server/knowledge';
import { liveValues } from '$lib/server/live';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, locals: { env, viewer } }) => {
	const team = await first<{ id: number; name: string }>(env.DB,
		"SELECT id,name FROM teams WHERE id=? AND archived=0 AND (kind!='exec' OR ?)", id(params.id), isExec(viewer) ? 1 : 0);
	if (!team) error(404, 'Document not found');
	const page = await teamPage(env.DB, team.id);
	if (!page || !canRead(viewer, page)) error(404, 'Document not found');
	const source = (await latestVersion(env.DB, page.id))?.body ?? '';
	const needsLive = hasLive(source) || !source.trim();
	const live = needsLive ? await liveValues(env.DB) : {};
	const body = source.trim() ? (hasLive(source) ? fillLive(source, live) : source) : live[`team_overview:${team.id}`] ?? '';
	return new Response(`# ${page.title}\n\n${body}\n`, { headers: {
		'Content-Type': 'text/markdown; charset=utf-8',
		'Content-Disposition': `attachment; filename="${slugify(team.name)}.md"`
	} });
};
