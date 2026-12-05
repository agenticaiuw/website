import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Public read-only endpoint for inline email images hosted in R2 under inline/<uuid>. */
export const GET: RequestHandler = async ({ params, locals: { env } }) => {
	const key = params.key ?? '';
	if (!UUID_RE.test(key)) error(404, 'Not found');
	const obj = await env.MAIL.get(`inline/${key}`);
	if (!obj) error(404, 'Not found');
	const contentType = obj.httpMetadata?.contentType ?? 'image/png';
	if (!contentType.startsWith('image/')) error(404, 'Not found');
	return new Response(obj.body, {
		headers: {
			'Content-Type': contentType,
			'Cache-Control': 'public, max-age=31536000, immutable',
			'X-Content-Type-Options': 'nosniff'
		}
	});
};
