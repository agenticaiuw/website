import { error, fail, redirect } from '@sveltejs/kit';
import { isExec } from '$lib/perm';
import { all, first } from '$lib/server/db';
import {
	listRecentHistory,
	restoreOutreachSnapshot,
	type EditHistoryRow,
	type OutreachSnapshot
} from '$lib/server/history';
import { formatDate } from '$lib/dates';
import { labelFor, type HistoryLabel, type Ref, type RefType } from '$lib/history-labels';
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
	/** For a website text change: the knowledge page that section is written on. */
	site_title: string | null;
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
	if (type === 'board_task' && id && id !== 'all') return `/board-tasks/${id}`;
	if (type === 'team' && id && id !== 'all') return `/teams/${id}`;
	if (type === 'person' && numeric) return `/people/${id}`;
	if (type === 'email' && numeric) return `/email/${id}`;
	return '';
}

function categoryFor(type: string): { category: HistoryEntry['category']; badge: string } {
	if (type === 'outreach') return { category: 'outreach', badge: 'Outreach' };
	if (type === 'meeting') return { category: 'meeting', badge: 'Meeting' };
	if (type === 'task' || type === 'board_task') return { category: 'task', badge: 'Task' };
	if (type === 'team') return { category: 'other', badge: 'Team' };
	if (type === 'person') return { category: 'other', badge: 'People' };
	if (type === 'email') return { category: 'other', badge: 'Email' };
	if (type === 'file') return { category: 'other', badge: 'Files' };
	if (type === 'form') return { category: 'other', badge: 'Form' };
	if (type === 'site') return { category: 'other', badge: 'Website' };
	if (type === 'settings' || type === 'availability' || type === 'passkeys' || type === 'connect') return { category: 'other', badge: 'Account' };
	return { category: 'other', badge: 'Hub' };
}

/** Where each kind of thing keeps its name. */
const NAMES: Record<RefType, string> = {
	task: 'SELECT id, title AS name FROM tasks',
	board_task: 'SELECT id, title AS name FROM board_tasks',
	meeting: 'SELECT id, title AS name, date FROM meetings',
	team: 'SELECT id, name FROM teams',
	person: 'SELECT id, name FROM members',
	email: 'SELECT id, subject AS name FROM inbox_threads'
};

/** The names of everything the labels point at, one query per kind. A deleted thing has none. */
async function namesFor(db: D1Database, refs: Ref[]): Promise<Map<string, string>> {
	const ids = new Map<RefType, Set<string>>();
	for (const r of refs) ids.set(r.type, (ids.get(r.type) ?? new Set()).add(r.id));
	const out = new Map<string, string>();
	await Promise.all(
		[...ids].map(async ([type, set]) => {
			const rows = await all<{ id: number | string; name: string; date?: string }>(
				db,
				`${NAMES[type]} WHERE CAST(id AS TEXT) IN (SELECT value FROM json_each(?))`,
				JSON.stringify([...set])
			).catch(() => []);
			for (const r of rows) out.set(`${type}:${r.id}`, r.date ? `${r.name} (${formatDate(r.date)})` : r.name);
		})
	);
	return out;
}

const payloadOf = (row: EditHistoryRow): Record<string, unknown> => {
	try {
		const obj = JSON.parse(row.after_json || '{}');
		return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
	} catch {
		return {};
	}
};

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
			        p.slug, p.title, wp.title AS site_title, m.name AS editor_name
			 FROM kb_revisions r
			 LEFT JOIN kb_pages p ON p.id = r.page_id
			 LEFT JOIN kb_website_fields wf ON wf.section = r.public_key
			 LEFT JOIN kb_pages wp ON wp.id = wf.page_id
			 LEFT JOIN members m ON m.id = r.edited_by
			 ORDER BY r.id DESC
			 LIMIT 60`
		).catch(() => [] as KbRevRow[])
	]);

	const entries: HistoryEntry[] = [];

	// The hub's own records of each change are stored as the request; say them in words, with names.
	const labels = new Map<number, HistoryLabel>();
	for (const e of edits) {
		const label = labelFor(e.summary, payloadOf(e));
		if (label) labels.set(e.id, label);
	}
	const names = await namesFor(
		locals.env.DB,
		[...labels.values()].flatMap((l) => [l.of, l.about]).filter((r): r is Ref => !!r)
	);
	const nameOf = (r?: Ref) => (r ? (names.get(`${r.type}:${r.id}`) ?? '') : '');

	for (const e of edits) {
		const { category, badge } = categoryFor(e.entity_type);
		const label = labels.get(e.id);
		const named = label ? label.name || nameOf(label.of) : '';
		entries.push({
			uid: `eh-${e.id}`,
			source: 'edit_history',
			history_id: e.id,
			category,
			badge,
			action: e.action,
			summary: label ? (named ? `${label.text}: ${named}` : label.text) : e.summary || `${e.entity_type} ${e.action}`,
			href: entityLink(e.entity_type, e.entity_id),
			editor_name: e.editor_name || 'Member',
			created_at: e.created_at,
			restorable: e.entity_type === 'outreach' && !!e.before_json && /^\d+$/.test(e.entity_id),
			meta: e.entity_type === 'outreach' ? outreachSnapshotMeta(e.before_json, e.after_json) : '',
			payloadPreview: label ? [...new Set([nameOf(label.about), label.detail].filter(Boolean))].join(' · ') : formatPayloadPreview(e)
		});
	}

	for (const r of kbRevs) {
		const isSite = !!r.public_key;
		const isSocial = !!r.social_post_id;
		// The Website badge already says where; the name is the page that text is written on.
		const baseTitle = isSite
			? r.site_title || r.public_key!.charAt(0).toUpperCase() + r.public_key!.slice(1)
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
