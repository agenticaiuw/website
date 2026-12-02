import { surveyArchiveKey, surveyPath } from '$lib/club-needs';
import { error, redirect } from '@sveltejs/kit';
import { canSeeFile, fileByKey, fileResponse } from '$lib/server/files';
import { isExec } from '$lib/perm';
import type { RequestHandler } from './$types';

/** Downloads one of the club's archived files (or serves images inline with ?inline=1). Execs can also download removed ones. */
export const GET: RequestHandler = async ({ params, url, locals: { env, viewer: v } }) => {
	if (params.key === surveyArchiveKey) redirect(303, surveyPath);
	const file = await fileByKey(env.DB, params.key);
	if (!file || !canSeeFile(v, file) || (file.removed_at && !isExec(v))) error(404, 'Not found');
	return fileResponse(env, file, { inline: url.searchParams.get('inline') === '1' });
};
