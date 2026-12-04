import { error, fail, redirect } from '@sveltejs/kit';
import { isExec } from '$lib/perm';
import { all, first } from '$lib/server/db';
import {
	listRecentHistory,
	restoreOutreachSnapshot,
	type EditHistoryRow,
	type OutreachSnapshot
} from '$lib/server/history';
import type { Actions, PageServerLoad } from './$types';

export type HistoryEntry = {
	uid: string;
	source: 'edit_history' | 'kb_revisions';
	history_id: number;
	category: 'outreach' | 'knowledge' | 'meeting' | 'task' | 'other';
	badge: string;
	action: string;
	summary: string;
	href: string;
	editor_name: string;
	created_at: string;
	restorable: boolean;
	meta: string;
	payloadPreview: string;
};

type KbRevRow = {
	id: number;
	page_id: number | null;
	public_key: string | null;
	social_post_id: number | null;
	note: string | null;
	edited_at: string;
	slug: string | null;
	title: string | null;
	editor_name: string | null;
};

function toSortMs(ts: string): number {
	if (!ts) return 0;
	const norm = ts.includes('T') ? ts : `${ts.replace(' ', 'T')}Z`;
	const ms = Date.parse(norm);
	return Number.isNaN(ms) ? 0 : ms;
}

function entityLink(type: string, id: string): string {
	const numeric = /^\d+$/.test(id);
	if (type === 'outreach' && numeric) return `/outreach/${id}`;
	if (type === 'meeting' && numeric) return `/meetings/${id}`;
	if (type === 'task' && numeric) return `/tasks/${id}`;
	if (type === 'team' && id && id !== 'all') return `/teams/${id}`;
	if (type === 'person' && numeric) return `/people/${id}`;
	if (type === 'email' && numeric) return `/email/${id}`;
	return '';
}

function categoryFor(type: string): { category: HistoryEntry['category']; badge: string } {
	if (type === 'outreach') return { category: 'outreach', badge: 'Grants & Contacts' };
	if (type === 'meeting') return { category: 'meeting', badge: 'Meeting' };
	if (type === 'task' || type === 'board_task') return { category: 'task', badge: 'Task' };
	if (type === 'team') return { category: 'other', badge: 'Team' };
	if (type === 'person') return { category: 'other', badge: 'People' };
	if (type === 'email') return { category: 'other', badge: 'Email' };
	if (type === 'file') return { category: 'other', badge: 'Files' };
	if (type === 'form') return { category: 'other', badge: 'Form' };
	return { category: 'other', badge: type || 'Hub' };
}

function outreachSnapshotMeta(beforeJson: string, afterJson: string): string {
	const raw = beforeJson || afterJson;
	if (!raw) return '';
	try {
		const snap = JSON.parse(raw) as OutreachSnapshot;
		if (!snap?.row) return '';
		const emailCount = (snap.links ?? []).filter((l) => l.kind === 'email').length;
		const fileCount = (snap.links ?? []).filter((l) => l.kind === 'file').length;
		const peopleCount = (snap.people ?? []).length;
		const reqCount = (snap.requests ?? []).length;
		const parts: string[] = [];
		if (emailCount) parts.push(`${emailCount} ${emailCount === 1 ? 'email' : 'emails'}`);
		if (fileCount) parts.push(`${fileCount} ${fileCount === 1 ? 'file' : 'files'}`);
		if (peopleCount) parts.push(`${peopleCount} ${peopleCount === 1 ? 'person' : 'people'}`);
		if (reqCount) parts.push(`${reqCount} ${reqCount === 1 ? 'request' : 'requests'}`);
		return parts.length ? `Snapshot: ${parts.join(' · ')}` : '';
	} catch {
		return '';
	}
}

function formatPayloadPreview(row: EditHistoryRow): string {
	if (row.entity_type === 'outreach') return '';
	const raw = row.after_json || row.before_json;
	if (!raw) return '';
	try {
		const obj = JSON.parse(raw) as Record<string, unknown>;
		const pairs = Object.entries(obj)
			.filter(([, v]) => v !== '' && v !== null && v !== undefined)
			.slice(0, 8)
			.map(([k, v]) => `${k}: ${String(v).slice(0, 120)}`);
		return pairs.join(' · ');
	} catch {
		return '';
	}
}

export const load: PageServerLoad = async ({ locals }) => {
	const viewer = locals.viewer!;
	if (!isExec(viewer)) error(403, 'Execs only');

	const [edits, kbRevs] = await Promise.all([
		listRecentHistory(locals.env.DB, 150),
		all<KbRevRow>(
			locals.env.DB,
			`SELECT r.id, r.page_id, r.public_key, r.social_post_id, r.note, r.edited_at,
			        p.slug, p.title, m.name AS editor_name
			 FROM kb_revisions r
			 LEFT JOIN kb_pages p ON p.id = r.page_id
			 LEFT JOIN members m ON m.id = r.edited_by
			 ORDER BY r.id DESC
			 LIMIT 60`
		).catch(() => [] as KbRevRow[])
	]);

	const entries: HistoryEntry[] = [];

	for (const e of edits) {
		const { category, badge } = categoryFor(e.entity_type);
		entries.push({
			uid: `eh-${e.id}`,
			source: 'edit_history',
			history_id: e.id,
			category,
			badge,
			action: e.action,
			summary: e.summary || `${e.entity_type} ${e.action}`,
			href: entityLink(e.entity_type, e.entity_id),
			editor_name: e.editor_name || 'Member',
			created_at: e.created_at,
			restorable: e.entity_type === 'outreach' && !!e.before_json && /^\d+$/.test(e.entity_id),
			meta: e.entity_type === 'outreach' ? outreachSnapshotMeta(e.before_json, e.after_json) : '',
			payloadPreview: formatPayloadPreview(e)
		});
	}

	for (const r of kbRevs) {
		const isSite = !!r.public_key;
		const isSocial = !!r.social_post_id;
		const baseTitle = isSite
			? `Website · ${r.public_key}`
			: isSocial
				? `Social post #${r.social_post_id}`
				: r.title || r.slug || (r.page_id ? `Knowledge page #${r.page_id}` : 'Knowledge base');
		const summary = r.note ? `${baseTitle} — ${r.note}` : `Edited ${baseTitle}`;
		entries.push({
			uid: `kb-${r.id}`,
			source: 'kb_revisions',
			history_id: r.id,
			category: 'knowledge',
			badge: isSite ? 'Website' : isSocial ? 'Social' : 'Knowledge base',
			action: 'revision',
			summary,
			href: isSite ? '/site' : r.slug ? `/handbook/${r.slug}` : '/handbook',
			editor_name: r.editor_name || 'Member',
			created_at: r.edited_at,
			restorable: false,
			meta: r.slug && !isSite && !isSocial ? 'Open page to restore older revisions' : '',
			payloadPreview: ''
		});
	}

	entries.sort((a, b) => toSortMs(b.created_at) - toSortMs(a.created_at));

	return {
		title: 'Edit history',
		active: 'history' as const,
		zone: locals.env.TIMEZONE,
		entries
	};
};

export const actions: Actions = {
	restoreOutreach: async ({ locals, request }) => {
		const viewer = locals.viewer!;
		if (!isExec(viewer)) error(403, 'Execs only');
		const f = await request.formData();
		const historyId = Number(f.get('history_id'));
		if (!Number.isInteger(historyId) || historyId <= 0) return fail(400, { error: 'Invalid history entry.' });

		const rec = await first<{ entity_id: string; before_json: string }>(
			locals.env.DB,
			`SELECT entity_id, before_json FROM edit_history WHERE id = ? AND entity_type = 'outreach'`,
			historyId
		);
		if (!rec?.before_json || !/^\d+$/.test(rec.entity_id)) {
			return fail(404, { error: 'No restorable snapshot found for this entry.' });
		}

		let snap: OutreachSnapshot;
		try {
			snap = JSON.parse(rec.before_json) as OutreachSnapshot;
		} catch {
			return fail(400, { error: 'Saved snapshot could not be read.' });
		}

		const outreachId = Number(rec.entity_id);
		const ok = await restoreOutreachSnapshot(locals.env.DB, outreachId, snap, viewer);
		if (!ok) return fail(400, { error: 'Could not restore snapshot.' });

		redirect(303, `/outreach/${outreachId}?ok=saved`);
	}
};
