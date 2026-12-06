import { error } from '@sveltejs/kit';
import { first } from '$lib/server/db';
import type { RequestHandler } from './$types';

const KEY_RE = /^[a-z0-9-]{8,80}$/i;

/** Public read-only endpoint for Hub photos explicitly marked show_on_website = 1. */
export const GET: RequestHandler = async ({ params, locals: { env } }) => {
	const key = (params.key ?? '').trim();
	if (!KEY_RE.test(key)) error(404, 'Not found');
	const row = await first<{ media_type: string }>(
		env.DB,
		`SELECT media_type FROM club_files
		 WHERE key = ? AND removed_at = '' AND show_on_website = 1 AND media_type LIKE 'image/%'`,
		key
	).catch(() => null);
	if (!row) error(404, 'Not found');
	const obj = await env.FILES.get(key);
	if (!obj) error(404, 'Not found');
	return new Response(obj.body, {
		headers: {
			'Content-Type': row.media_type,
			'Cache-Control': 'public, max-age=86400',
			'Access-Control-Allow-Origin': '*',
			'X-Content-Type-Options': 'nosniff'
		}
	});
};
