import { error, redirect } from '@sveltejs/kit';
import { nowIso, run } from '$lib/server/db';
import { canRemoveFile, fileByKey } from '$lib/server/files';
import { id } from '$lib/server/form';
import type { RequestHandler } from './$types';

/** Soft-removes a team file (execs can still recover it if needed). */
export const POST: RequestHandler = async ({ params, locals: { env, viewer: v } }) => {
	const teamId = id(params.id);
	const file = await fileByKey(env.DB, params.key);
	if (!teamId || !file || file.team_id !== teamId || file.removed_at) error(404, 'Not found');
	if (!canRemoveFile(v, file)) redirect(303, `/teams/${teamId}?tab=files&error=forbidden`);
	await run(env.DB, 'UPDATE club_files SET removed_at = ?, removed_by = ? WHERE key = ?', nowIso(), v.id, file.key);
	redirect(303, `/teams/${teamId}?tab=files&ok=file-removed`);
};
