import { json } from '@sveltejs/kit';
import { registerPasskey, type RegistrationInput } from '$lib/server/passkeys';
import type { RequestHandler } from './$types';

/** Step 2 of adding a passkey: store the device's public key. */
export const POST: RequestHandler = async ({ request, url, locals: { env, viewer } }) => {
	const body = (await request.json().catch(() => null)) as Partial<RegistrationInput> | null;
	if (!body || typeof body.id !== 'string' || typeof body.clientDataJSON !== 'string' || typeof body.publicKey !== 'string' || typeof body.alg !== 'number') {
		return json({ ok: false, reason: 'Malformed request.' }, { status: 400 });
	}
	const res = await registerPasskey(env, viewer, url, { id: body.id, clientDataJSON: body.clientDataJSON, publicKey: body.publicKey, alg: body.alg, label: String(body.label ?? '') });
	return json(res, { status: res.ok ? 200 : 400 });
};
