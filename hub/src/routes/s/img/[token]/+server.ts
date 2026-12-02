import { error } from '@sveltejs/kit';
import { first } from '$lib/server/db';
import { verifyShareToken } from '$lib/server/share';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, locals: { env } }) => {
	const payload = await verifyShareToken(env.APP_SECRET, params.token);
	if (!payload) error(404, 'Not found');

	let key: string | null = null;
	let mediaType = 'image/jpeg';

	if (payload.kind === 'photo') {
		const row = await first<{ key: string; media_type: string }>(
			env.DB,
			`SELECT key, media_type FROM club_files WHERE key = ? AND removed_at = '' AND media_type LIKE 'image/%'`,
			payload.key
		);
		if (row) {
			key = row.key;
			mediaType = row.media_type;
		}
	} else if (payload.kind === 'photo-group') {
		const row = await first<{ key: string; media_type: string }>(
			env.DB,
			`SELECT key, media_type FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' AND photo_group = ?
			 ORDER BY COALESCE(NULLIF(taken_at, ''), updated_at) DESC, name COLLATE NOCASE LIMIT 1`,
			payload.group
		);
		if (row) {
			key = row.key;
			mediaType = row.media_type;
		}
	} else if (payload.kind === 'photos') {
		const row = await first<{ key: string; media_type: string }>(
			env.DB,
			`SELECT key, media_type FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%'
			 ORDER BY COALESCE(NULLIF(taken_at, ''), updated_at) DESC, name COLLATE NOCASE LIMIT 1`
		);
		if (row) {
			key = row.key;
			mediaType = row.media_type;
		}
	}

	if (!key) error(404, 'Not found');
	const obj = await env.FILES.get(key);
	if (!obj) error(404, 'Not found');

	return new Response(obj.body, {
		headers: {
			'Content-Type': mediaType || 'image/jpeg',
			'Cache-Control': 'public, max-age=300',
			'X-Content-Type-Options': 'nosniff'
		}
	});
};
