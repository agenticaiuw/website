import { error, json, redirect } from '@sveltejs/kit';
import { first, run } from '$lib/server/db';
import { addFiles, UPLOAD_LIMIT } from '$lib/server/files';
import { id } from '$lib/server/form';
import { isExec } from '$lib/perm';
import type { RequestHandler } from './$types';

const EXT_MIME: Record<string, string> = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	gif: 'image/gif',
	webp: 'image/webp',
	avif: 'image/avif',
	heic: 'image/heic',
	heif: 'image/heif',
	pdf: 'application/pdf'
};

function inferType(file: File): string {
	if (file.type && file.type !== 'application/octet-stream') return file.type;
	const ext = (file.name || '').split('.').pop()?.toLowerCase() ?? '';
	return EXT_MIME[ext] ?? file.type ?? 'application/octet-stream';
}

function cleanFolderName(raw: unknown): string {
	return typeof raw === 'string'
		? raw
				.replace(/[\r\n/\\]+/g, ' ')
				.trim()
				.slice(0, 80)
		: '';
}

/** Upload files directly to a team's R2 storage (optionally into a folder), or create a folder. */
export const POST: RequestHandler = async ({ params, request, locals: { env, viewer: v } }) => {
	const teamId = id(params.id);
	const team = teamId ? await first<{ id: number; kind: 'exec' | 'project'; archived: number }>(env.DB, 'SELECT id, kind, archived FROM teams WHERE id = ?', teamId) : null;
	if (!team || team.archived || (team.kind === 'exec' && !isExec(v))) error(404, 'Not found');

	const wantsJson = request.headers.get('accept')?.includes('application/json') ?? false;
	const fail = (code: string, status = 400, folder = '') => {
		if (wantsJson) return json({ ok: false, error: code }, { status });
		const f = folder ? `&folder=${encodeURIComponent(folder)}` : '';
		redirect(303, `/teams/${team.id}?tab=files${f}&error=${code}`);
	};
	const succeed = (okCode: string, folder = '') => {
		if (wantsJson) return json({ ok: true, folder });
		const f = folder ? `&folder=${encodeURIComponent(folder)}` : '';
		redirect(303, `/teams/${team.id}?tab=files${f}&ok=${okCode}`);
	};

	if (!isExec(v) && !v.teamIds.has(team.id)) return fail('forbidden', 403);

	// Reject oversized payloads before formData() tries to buffer them in Worker RAM (avoids 500 OOM).
	const contentLength = Number(request.headers.get('content-length') ?? '0');
	if (Number.isFinite(contentLength) && contentLength > UPLOAD_LIMIT + 2 * 1024 * 1024) {
		return fail('library-file', 413);
	}

	let form: FormData;
	try {
		form = await request.formData();
	} catch {
		return fail('library-file', 400);
	}

	const op = String(form.get('op') ?? '').trim();
	if (op === 'create-folder') {
		const name = cleanFolderName(form.get('name'));
		if (!name) return fail('missing', 400);
		await run(
			env.DB,
			'INSERT OR IGNORE INTO team_file_folders (team_id, name, created_by) VALUES (?, ?, ?)',
			team.id,
			name,
			v.id
		);
		return succeed('saved', name);
	}

	if (op === 'group-photos') {
		const folder = cleanFolderName(form.get('folder'));
		const groupName = String(form.get('group') ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 100);
		const keys = form
			.getAll('keys')
			.flatMap((x) => String(x).split(','))
			.map((k) => k.trim())
			.filter(Boolean);
		if (!keys.length) return fail('missing', 400, folder);
		await env.DB.batch(
			keys.map((key) =>
				env.DB.prepare('UPDATE club_files SET photo_group = ? WHERE key = ? AND team_id = ?').bind(groupName, key, team.id)
			)
		);
		return succeed('saved', folder);
	}

	if (op === 'rename-group') {
		const folder = cleanFolderName(form.get('folder'));
		const oldGroup = String(form.get('old_group') ?? '').trim();
		const newGroup = String(form.get('new_group') ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 100);
		if (!oldGroup) return fail('missing', 400, folder);
		await run(env.DB, 'UPDATE club_files SET photo_group = ? WHERE team_id = ? AND photo_group = ?', newGroup, team.id, oldGroup);
		return succeed('saved', folder);
	}

	const folder = cleanFolderName(form.get('folder'));
	const photoGroup = String(form.get('photo_group') ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 100);
	const uploads = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
	if (!uploads.length) return fail('missing', 400, folder);

	const total = uploads.reduce((sum, f) => sum + f.size, 0);
	if (total > UPLOAD_LIMIT) return fail('library-file', 413, folder);

	if (folder) {
		await run(
			env.DB,
			'INSERT OR IGNORE INTO team_file_folders (team_id, name, created_by) VALUES (?, ?, ?)',
			team.id,
			folder,
			v.id
		).catch(() => null);
	}

	// Upload one file at a time so multi-photo uploads never spike Worker isolate memory.
	for (const f of uploads) {
		const item = {
			name: (f.name || 'file').replace(/[\r\n]/g, ' ').trim().slice(0, 180) || 'file',
			type: inferType(f),
			bytes: await f.arrayBuffer()
		};
		const ok = await addFiles(env, v.id, team.id, [item], folder, photoGroup);
		if (!ok) return fail('file-space', 507, folder);
	}

	return succeed('uploaded', folder);
};
