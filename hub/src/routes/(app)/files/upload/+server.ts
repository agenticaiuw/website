import { error, json } from '@sveltejs/kit';
import { first } from '$lib/server/db';
import { extractExifTakenAt } from '$lib/server/exif';
import { FILES_BUDGET, UPLOAD_LIMIT, uploadPlaces } from '$lib/server/files';
import { id as parseId } from '$lib/server/form';
import type { RequestHandler } from './$types';

/** Direct inline file upload used by /upload slash command, paste, and drag-and-drop across Hub editors. */
export const POST: RequestHandler = async ({ request, locals: { env, viewer } }) => {
	const places = await uploadPlaces(env.DB, viewer);
	if (!places.length) error(403, 'You do not have permission to upload files.');

	const fd = await request.formData().catch(() => null);
	if (!fd) error(400, 'Expected multipart/form-data.');

	const rawTeam = fd.get('team_id');
	const requestedTeam = rawTeam ? parseId(String(rawTeam)) : null;
	let targetTeam: number | null = null;
	if (requestedTeam !== null) {
		const allowed = places.find((p) => p.id === requestedTeam);
		if (!allowed) error(403, 'Cannot upload to that team.');
		targetTeam = allowed.id;
	} else {
		// Execs default to Whole club (null); project members default to their first active project team.
		const club = places.find((p) => p.id === null);
		targetTeam = club ? null : places[0].id;
	}

	const entries = fd.getAll('files').filter((x): x is File => x instanceof File && x.size > 0);
	if (!entries.length) error(400, 'No files provided.');

	let total = 0;
	for (const f of entries) total += f.size;
	if (total > UPLOAD_LIMIT) error(413, 'Upload exceeds the 32 MB limit.');

	const used = (await first<{ n: number }>(env.DB, 'SELECT COALESCE(SUM(size), 0) AS n FROM club_files'))?.n ?? 0;
	if (used + total > FILES_BUDGET) error(507, 'Club file storage budget reached.');

	const uploaded: { key: string; name: string; href: string; media_type: string; size: number }[] = [];
	const keys: string[] = [];

	try {
		for (const f of entries) {
			const bytes = await f.arrayBuffer();
			const key = crypto.randomUUID();
			const name = (f.name || 'attachment').trim().slice(0, 180);
			const mediaType = (f.type || 'application/octet-stream').slice(0, 120);
			const takenAt = /^image\/jpe?g$/i.test(mediaType) ? extractExifTakenAt(bytes) : '';
			await env.FILES.put(key, bytes, { httpMetadata: { contentType: mediaType } });
			keys.push(key);
			await env.DB.prepare(
				'INSERT INTO club_files (key, name, media_type, size, team_id, uploaded_by, taken_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
			)
				.bind(key, name, mediaType, bytes.byteLength, targetTeam, viewer.id, takenAt)
				.run();
			uploaded.push({
				key,
				name,
				href: `/files/${encodeURIComponent(key)}`,
				media_type: mediaType,
				size: bytes.byteLength
			});
		}
	} catch (e) {
		if (keys.length) await env.FILES.delete(keys).catch(() => {});
		throw e;
	}

	return json({ files: uploaded });
};
