import { redirect } from '@sveltejs/kit';
import { passkeyById, revokePasskey } from '$lib/server/passkeys';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, locals: { env, viewer } }) => {
	const key = await passkeyById(env.DB, params.id);
	const ok = await revokePasskey(env.DB, viewer, params.id);
	redirect(303, `/people/${key?.member_id ?? viewer.id}?${ok ? 'ok=passkey-removed' : 'error=forbidden'}#passkeys`);
};
