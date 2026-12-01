import { json } from '@sveltejs/kit';
import { registrationOptions } from '$lib/server/passkeys';
import type { RequestHandler } from './$types';

/** Step 1 of adding a passkey: a one-time challenge and this site's details for the device. */
export const POST: RequestHandler = async ({ url, locals: { env, viewer } }) => json(await registrationOptions(env.DB, viewer, url));
