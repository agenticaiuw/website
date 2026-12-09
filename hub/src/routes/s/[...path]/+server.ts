import { error, redirect } from '@sveltejs/kit';
import { formatDate, formatTimeRange } from '$lib/dates';
import { first } from '$lib/server/db';
import { formatPhotoDayDate, isLinkPreviewBot, renderOgHtml, verifyShareToken } from '$lib/server/files';
import type { RequestHandler } from './$types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMG_ORDER = "COALESCE(NULLIF(taken_at, ''), updated_at) DESC, name COLLATE NOCASE LIMIT 1";

export const GET: RequestHandler = async ({ params, request, url, locals: { env } }) => {
	const parts = params.path.split('/').filter(Boolean);
	if (parts[0] === 'mail-img' && parts.length === 2) {
		const key = parts[1];
		if (!UUID_RE.test(key)) error(404, 'Not found');
		const obj = await env.MAIL.get(`inline/${key}`);
		const ct = obj?.httpMetadata?.contentType ?? 'image/png';
		if (!obj || !ct.startsWith('image/')) error(404, 'Not found');
		return new Response(obj.body, { headers: { 'Content-Type': ct, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' } });
	}
	if (parts[0] === 'img' && parts.length === 2) {
		const payload = await verifyShareToken(env.APP_SECRET, decodeURIComponent(parts[1]));
		if (!payload) error(404, 'Not found');
		const row =
			payload.kind === 'photo'
				? await first<{ key: string; media_type: string }>(env.DB, `SELECT key, media_type FROM club_files WHERE key = ? AND removed_at = '' AND media_type LIKE 'image/%'`, payload.key)
				: payload.kind === 'photo-group'
					? await first<{ key: string; media_type: string }>(env.DB, `SELECT key, media_type FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' AND photo_group = ? ORDER BY ${IMG_ORDER}`, payload.group)
					: payload.kind === 'photos'
						? await first<{ key: string; media_type: string }>(env.DB, `SELECT key, media_type FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' ORDER BY ${IMG_ORDER}`)
						: null;
		const obj = row ? await env.FILES.get(row.key) : null;
		if (!row || !obj) error(404, 'Not found');
		return new Response(obj.body, { headers: { 'Content-Type': row.media_type || 'image/jpeg', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
	}
	if (parts.length !== 1) error(404, 'Not found');
	const token = decodeURIComponent(parts[0]);
	const payload = await verifyShareToken(env.APP_SECRET, token);
	if (!payload) error(404, 'Not found');
	const bot = isLinkPreviewBot(request.headers.get('User-Agent')) || url.searchParams.get('preview') === '1';
	const imgUrl = `${url.origin}/s/img/${encodeURIComponent(token)}`;
	if (payload.kind === 'photos') {
		if (!bot) redirect(302, '/photos');
		const row = await first<{ n: number; latest_key: string | null }>(env.DB, `SELECT COUNT(*) AS n, (SELECT key FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' ORDER BY ${IMG_ORDER}) AS latest_key FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%'`);
		const n = row?.n ?? 0;
		return renderOgHtml({ title: 'Club Photos — Agentic AI UW Hub', description: n ? `${n} ${n === 1 ? 'photo' : 'photos'} in the Hub gallery.` : 'Club photo gallery in the Hub.', url: `${url.origin}/photos`, image: row?.latest_key ? imgUrl : undefined });
	}
	if (payload.kind === 'photo-group') {
		if (!bot) redirect(302, '/photos');
		const row = await first<{ n: number; key: string | null; taken_at: string; updated_at: string }>(
			env.DB,
			`SELECT COUNT(*) AS n, (SELECT key FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' AND photo_group = ?1 ORDER BY ${IMG_ORDER}) AS key, COALESCE((SELECT taken_at FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' AND photo_group = ?1 ORDER BY ${IMG_ORDER}), '') AS taken_at, COALESCE((SELECT updated_at FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' AND photo_group = ?1 ORDER BY ${IMG_ORDER}), '') AS updated_at FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' AND photo_group = ?1`,
			payload.group
		);
		if (!row?.n) error(404, 'Not found');
		return renderOgHtml({ title: `${payload.group} — Agentic AI UW Photos`, description: [`${row.n} ${row.n === 1 ? 'photo' : 'photos'}`, formatPhotoDayDate(row.taken_at, row.updated_at)].filter(Boolean).join(' · '), url: `${url.origin}/photos`, image: row.key ? imgUrl : undefined });
	}
	if (payload.kind === 'photo') {
		if (!bot) redirect(302, '/photos');
		const row = await first<{ name: string; taken_at: string; updated_at: string; photo_group: string }>(env.DB, `SELECT name, COALESCE(taken_at, '') AS taken_at, updated_at, COALESCE(photo_group, '') AS photo_group FROM club_files WHERE key = ? AND removed_at = '' AND media_type LIKE 'image/%'`, payload.key);
		if (!row) error(404, 'Not found');
		return renderOgHtml({ title: row.photo_group ? `${row.photo_group} · ${row.name}` : row.name, description: [formatPhotoDayDate(row.taken_at, row.updated_at), 'Agentic AI UW Hub Photos'].filter(Boolean).join(' · '), url: `${url.origin}/photos`, image: imgUrl });
	}
	if (payload.kind === 'meeting') {
		if (!bot) redirect(302, `/meetings/${payload.id}`);
		const m = await first<{ title: string; date: string; time: string; end_time: string; location: string }>(env.DB, 'SELECT title, date, time, end_time, location FROM meetings WHERE id = ?', payload.id);
		if (!m) error(404, 'Not found');
		return renderOgHtml({ title: `${m.title} — Agentic AI UW`, description: [[formatDate(m.date), formatTimeRange(m.time, m.end_time)].filter(Boolean).join(' · '), m.location].filter(Boolean).join(' · ') || 'Agentic AI UW meeting', url: `${url.origin}/meetings/${payload.id}` });
	}
	error(404, 'Not found');
};
