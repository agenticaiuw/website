import { all } from '$lib/server/db';
import { canRemoveFile, canSeeFile, uploadPlaces } from '$lib/server/files';
import type { PageServerLoad } from './$types';

export interface PhotoRow {
	key: string;
	name: string;
	media_type: string;
	size: number;
	updated_at: string;
	taken_at: string;
	photo_group: string;
	team_id: number | null;
	team_name: string | null;
	team_kind: 'exec' | 'project' | null;
	uploaded_by: number | null;
	uploader_name: string | null;
}

export const load: PageServerLoad = async ({ locals: { env, viewer: v } }) => {
	const db = env.DB;
	const [rows, places] = await Promise.all([
		all<PhotoRow>(
			db,
			`SELECT f.key, f.name, f.media_type, f.size, f.updated_at,
				COALESCE(f.taken_at, '') AS taken_at,
				COALESCE(f.photo_group, '') AS photo_group,
				f.team_id, t.name AS team_name, t.kind AS team_kind,
				f.uploaded_by, m.name AS uploader_name
			 FROM club_files f
			 LEFT JOIN teams t ON t.id = f.team_id
			 LEFT JOIN members m ON m.id = f.uploaded_by
			 WHERE f.removed_at = '' AND f.media_type LIKE 'image/%'
			 ORDER BY COALESCE(NULLIF(f.taken_at, ''), f.updated_at) DESC, f.name COLLATE NOCASE`
		),
		uploadPlaces(db, v)
	]);

	const photos = rows
		.filter((r) => canSeeFile(v, r))
		.map((r) => ({
			key: r.key,
			name: r.name,
			media_type: r.media_type,
			size: r.size,
			updated_at: r.updated_at,
			taken_at: r.taken_at,
			photo_group: r.photo_group,
			team_id: r.team_id,
			team_name: r.team_name,
			uploader_name: r.uploader_name,
			canManage: canRemoveFile(v, r)
		}));

	return {
		title: 'Photos',
		active: 'photos' as const,
		photos,
		places,
		canUpload: places.length > 0
	};
};
