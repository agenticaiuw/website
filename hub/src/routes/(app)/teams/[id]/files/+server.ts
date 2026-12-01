import { error, redirect } from '@sveltejs/kit';
import { first } from '$lib/server/db';
import { addFiles, UPLOAD_LIMIT } from '$lib/server/files';
import { id } from '$lib/server/form';
import { isExec } from '$lib/perm';
import type { RequestHandler } from './$types';

/** Upload one or more files directly to a team's R2 storage (e.g. invoices, receipts, specs, PDFs). */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const teamId = id(params.id);
	const team = teamId ? await first<{ id: number; kind: 'exec' | 'project'; archived: number }>(env.DB, 'SELECT id, kind, archived FROM teams WHERE id = ?', teamId) : null;
	if (!team || team.archived || (team.kind === 'exec' && !isExec(v))) error(404, 'Not found');
	if (!isExec(v) && !v.teamIds.has(team.id)) redirect(303, `/teams/${team.id}?tab=files&error=forbidden`);
	const form = await request.formData();
	const uploads = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
	if (!uploads.length) redirect(303, `/teams/${team.id}?tab=files&error=missing`);
	const total = uploads.reduce((sum, f) => sum + f.size, 0);
	if (total > UPLOAD_LIMIT) redirect(303, `/teams/${team.id}?tab=files&error=library-file`);
	const items = await Promise.all(
		uploads.map(async (f) => ({
			name: (f.name || 'file').replace(/[\r\n]/g, ' ').trim().slice(0, 180) || 'file',
			type: f.type || 'application/octet-stream',
			bytes: await f.arrayBuffer()
		}))
	);
	const ok = await addFiles(env, v.id, team.id, items);
	if (!ok) redirect(303, `/teams/${team.id}?tab=files&error=file-space`);
	redirect(303, `/teams/${team.id}?tab=files&ok=uploaded`);
};
