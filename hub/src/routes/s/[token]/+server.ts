import { error, redirect } from '@sveltejs/kit';
import { formatDate, formatTimeRange } from '$lib/dates';
import { first } from '$lib/server/db';
import { formatPhotoDayDate, isLinkPreviewBot, renderOgHtml, verifyShareToken } from '$lib/server/share';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, request, url, locals: { env } }) => {
	const token = params.token;
	const payload = await verifyShareToken(env.APP_SECRET, token);
	if (!payload) error(404, 'Not found');

	const bot = isLinkPreviewBot(request.headers.get('User-Agent')) || url.searchParams.get('preview') === '1';

	if (payload.kind === 'photos') {
		if (!bot) redirect(302, '/photos');
		const row = await first<{ n: number; latest_key: string | null }>(
			env.DB,
			`SELECT COUNT(*) AS n,
				(SELECT key FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%'
				 ORDER BY COALESCE(NULLIF(taken_at, ''), updated_at) DESC, name COLLATE NOCASE LIMIT 1) AS latest_key
			 FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%'`
		);
		const n = row?.n ?? 0;
		return renderOgHtml({
			title: 'Club Photos — Agentic AI UW Hub',
			description: n ? `${n} ${n === 1 ? 'photo' : 'photos'} in the Hub gallery. Sign in to view.` : 'Club photo gallery in the Hub.',
			url: `${url.origin}/photos`,
			image: row?.latest_key ? `${url.origin}/s/img/${encodeURIComponent(token)}` : undefined
		});
	}

	if (payload.kind === 'photo-group') {
		if (!bot) redirect(302, '/photos');
		const row = await first<{ n: number; key: string | null; taken_at: string; updated_at: string }>(
			env.DB,
			`SELECT COUNT(*) AS n,
				(SELECT key FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' AND photo_group = ?1
				 ORDER BY COALESCE(NULLIF(taken_at, ''), updated_at) DESC, name COLLATE NOCASE LIMIT 1) AS key,
				COALESCE((SELECT taken_at FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' AND photo_group = ?1
				 ORDER BY COALESCE(NULLIF(taken_at, ''), updated_at) DESC, name COLLATE NOCASE LIMIT 1), '') AS taken_at,
				COALESCE((SELECT updated_at FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' AND photo_group = ?1
				 ORDER BY COALESCE(NULLIF(taken_at, ''), updated_at) DESC, name COLLATE NOCASE LIMIT 1), '') AS updated_at
			 FROM club_files WHERE removed_at = '' AND media_type LIKE 'image/%' AND photo_group = ?1`,
			payload.group
		);
		if (!row?.n) error(404, 'Not found');
		const dateStr = formatPhotoDayDate(row.taken_at, row.updated_at);
		const desc = [
			`${row.n} ${row.n === 1 ? 'photo' : 'photos'}`,
			dateStr,
			'Sign in to the Hub to view all.'
		]
			.filter(Boolean)
			.join(' · ');
		return renderOgHtml({
			title: `${payload.group} — Agentic AI UW Photos`,
			description: desc,
			url: `${url.origin}/photos`,
			image: row.key ? `${url.origin}/s/img/${encodeURIComponent(token)}` : undefined
		});
	}

	if (payload.kind === 'photo') {
		if (!bot) redirect(302, '/photos');
		const row = await first<{ name: string; taken_at: string; updated_at: string; photo_group: string }>(
			env.DB,
			`SELECT name, COALESCE(taken_at, '') AS taken_at, updated_at, COALESCE(photo_group, '') AS photo_group
			 FROM club_files WHERE key = ? AND removed_at = '' AND media_type LIKE 'image/%'`,
			payload.key
		);
		if (!row) error(404, 'Not found');
		const dateStr = formatPhotoDayDate(row.taken_at, row.updated_at);
		return renderOgHtml({
			title: row.photo_group ? `${row.photo_group} · ${row.name}` : row.name,
			description: [dateStr, 'Agentic AI UW Hub Photos'].filter(Boolean).join(' · '),
			url: `${url.origin}/photos`,
			image: `${url.origin}/s/img/${encodeURIComponent(token)}`
		});
	}

	if (payload.kind === 'meeting') {
		if (!bot) redirect(302, `/meetings/${payload.id}`);
		const m = await first<{ title: string; date: string; time: string; end_time: string; location: string }>(
			env.DB,
			`SELECT title, date, time, end_time, location FROM meetings WHERE id = ?`,
			payload.id
		);
		if (!m) error(404, 'Not found');
		const when = [formatDate(m.date), formatTimeRange(m.time, m.end_time)].filter(Boolean).join(' · ');
		return renderOgHtml({
			title: `${m.title} — Agentic AI UW`,
			description: [when, m.location].filter(Boolean).join(' · ') || 'Agentic AI UW meeting',
			url: `${url.origin}/meetings/${payload.id}`
		});
	}

	error(404, 'Not found');
};
