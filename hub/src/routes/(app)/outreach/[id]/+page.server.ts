import { error, json, redirect } from '@sveltejs/kit';
import { backlinksFor } from '$lib/server/knowledge';
import { all, first, run } from '$lib/server/db';
import { earliestThreadDate } from '$lib/server/inbox';
import { businessOnly, id, readForm, str } from '$lib/server/form';
import { listEntityHistory, recordEdit, restoreOutreachSnapshot, snapshotOutreach, type OutreachSnapshot } from '$lib/server/history';
import { deleteOutreach, linkHref, outreachById, outreachOptions, readOutreach, saveOutreach, type Outreach, type OutreachPerson, type OutreachRequest } from '$lib/server/outreach';
import { isPriorityOutreach } from '$lib/ui';
import type { Env, Viewer } from '$lib/types';
import type { Actions, PageServerLoad } from './$types';

export type LinkedEmail = { id: number; subject: string; sender: string; first_on: string; last_at: string; link_id: number | null };
export type LinkedFile = { key: string; name: string; media_type: string; size: number; link_id: number | null };
export type OutreachMeeting = { id: number; meeting_date: string; location: string; attendees: string; summary: string; created_at: string };

export const load: PageServerLoad = async ({ params, locals: { env, viewer } }) => {
	businessOnly(viewer);
	const row = await outreachById(env.DB, id(params.id) ?? 0);
	if (!row) error(404, 'Not found');

	const [options, linkRows, people, requests, meetings, backlinks, history] = await Promise.all([
		outreachOptions(env.DB),
		all<{ id: number; kind: 'email' | 'file'; ref_id: string; label: string }>(env.DB, 'SELECT id, kind, ref_id, label FROM outreach_links WHERE outreach_id = ? ORDER BY id DESC', row.id).catch(() => []),
		all<OutreachPerson>(env.DB, 'SELECT id, outreach_id, name, role, email, notes, created_at FROM outreach_people WHERE outreach_id = ? ORDER BY id ASC', row.id).catch(() => []),
		all<OutreachRequest>(env.DB, 'SELECT id, outreach_id, title, amount, status, notes, created_at FROM outreach_requests WHERE outreach_id = ? ORDER BY id ASC', row.id).catch(() => []),
		all<OutreachMeeting>(env.DB, 'SELECT id, meeting_date, location, attendees, summary, created_at FROM outreach_meetings WHERE outreach_id = ? ORDER BY meeting_date DESC, id DESC', row.id).catch(() => []),
		backlinksFor(env.DB, viewer, `/outreach/${row.id}`),
		listEntityHistory(env.DB, 'outreach', row.id, 30)
	]);

	const emailLinks = new Map<number, number | null>();
	const fileLinks = new Map<string, number | null>();
	for (const l of linkRows) {
		if (l.kind === 'email' && /^\d+$/.test(l.ref_id)) emailLinks.set(Number(l.ref_id), l.id);
		else if (l.kind === 'file' && l.ref_id) fileLinks.set(l.ref_id, l.id);
	}

	const rawIds = [...emailLinks.keys()];
	const merged = rawIds.length
		? await all<{ id: number; target_id: number }>(env.DB, `SELECT id, COALESCE(merged_into, id) AS target_id FROM inbox_threads WHERE id IN (${rawIds.map(() => '?').join(', ')})`, ...rawIds).catch(() => [])
		: [];
	const canonical = new Map<number, number | null>();
	for (const [origId, linkId] of emailLinks) {
		const target = merged.find((m) => m.id === origId)?.target_id ?? origId;
		if (!canonical.has(target) || canonical.get(target) === null) canonical.set(target, linkId);
	}

	const emailIds = [...canonical.keys()];
	const fileKeys = [...fileLinks.keys()];
	const qMarks = (n: number) => Array(n).fill('?').join(', ');
	const [emailsRaw, emailMsgs, filesRaw] = await Promise.all([
		emailIds.length
			? all<{ id: number; subject: string; last_at: string; sender: string }>(
					env.DB,
					`SELECT t.id, t.subject, t.last_at, COALESCE((SELECT COALESCE(NULLIF(m.from_name, ''), m.from_email) FROM inbox_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1), '') AS sender
					 FROM inbox_threads t WHERE t.id IN (${qMarks(emailIds.length)})`,
					...emailIds
				).catch(() => [])
			: Promise.resolve([]),
		emailIds.length
			? all<{ thread_id: number; created_at: string; text: string }>(env.DB, `SELECT thread_id, created_at, text FROM inbox_messages WHERE thread_id IN (${qMarks(emailIds.length)})`, ...emailIds).catch(() => [])
			: Promise.resolve([]),
		fileKeys.length
			? all<{ key: string; name: string; media_type: string; size: number }>(env.DB, `SELECT key, name, media_type, size FROM club_files WHERE removed_at = '' AND key IN (${qMarks(fileKeys.length)}) ORDER BY updated_at DESC`, ...fileKeys).catch(() => [])
			: Promise.resolve([])
	]);

	const msgsByThread = new Map<number, { created_at: string; text: string }[]>();
	for (const m of emailMsgs) (msgsByThread.get(m.thread_id) ?? msgsByThread.set(m.thread_id, []).get(m.thread_id)!).push(m);

	const linkedEmails: LinkedEmail[] = emailsRaw
		.map((e) => ({ ...e, first_on: earliestThreadDate(msgsByThread.get(e.id) ?? [], e.last_at), link_id: canonical.get(e.id) ?? null }))
		.sort((a, b) => (b.first_on || b.last_at).localeCompare(a.first_on || a.last_at));
	const linkedFiles: LinkedFile[] = filesRaw.map((f) => ({ ...f, link_id: fileLinks.get(f.key) ?? null }));

	return {
		title: row.organization || row.name,
		active: 'teams' as const,
		zone: env.TIMEZONE,
		row,
		inPriority: isPriorityOutreach(row, requests.length + people.length + meetings.length + linkedEmails.length + linkedFiles.length > 0),
		href: linkHref(row.link),
		options,
		people,
		requests,
		meetings,
		linkedEmails,
		linkedFiles,
		backlinks,
		history: history.map((h) => ({ id: h.id, action: h.action, summary: h.summary, editor_name: h.editor_name, created_at: h.created_at, restorable: !!h.before_json }))
	};
};

type EditRes = { action: string; summary: string; afterNull?: boolean; redirectTo?: string; jsonRes?: unknown } | null;

async function withEdit(params: { id: string }, locals: { env: Env; viewer: Viewer }, fn: (row: Outreach, label: string) => Promise<EditRes>) {
	businessOnly(locals.viewer);
	const row = await outreachById(locals.env.DB, id(params.id) ?? 0);
	if (!row) error(404, 'Not found');
	const before = await snapshotOutreach(locals.env.DB, row.id);
	const res = await fn(row, row.organization || row.name);
	if (!res) redirect(303, `/outreach/${row.id}?ok=saved`);
	const after = res.afterNull ? null : await snapshotOutreach(locals.env.DB, row.id);
	await recordEdit(locals.env.DB, { entityType: 'outreach', entityId: row.id, action: res.action, summary: res.summary, before, after, editor: locals.viewer });
	if (res.jsonRes) return res.jsonRes;
	redirect(303, res.redirectTo ?? `/outreach/${row.id}?ok=saved`);
}

const delSub = (table: string, field: string, action: string, verb: string) =>
	({ params, request, locals }: { params: { id: string }; request: Request; locals: { env: Env; viewer: Viewer } }) =>
		withEdit(params, locals, async (row, label) => {
			const sid = id((await readForm(request))[field]);
			if (!sid) return null;
			await run(locals.env.DB, `DELETE FROM ${table} WHERE id = ? AND outreach_id = ?`, sid, row.id);
			return { action, summary: `${verb} ${label}` };
		});

async function upsertSub(db: D1Database, table: string, cols: readonly string[], vals: string[], rowId: number, subId: number | null) {
	if (subId) {
		await run(db, `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND outreach_id = ?`, ...vals, subId, rowId);
	} else {
		await run(db, `INSERT INTO ${table} (outreach_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`, rowId, ...vals);
	}
}

export const actions: Actions = {
	togglePriority: ({ params, request, locals }) =>
		withEdit(params, locals, async (row, label) => {
			const next = str((await readForm(request)).priority, 20) === 'Focus' ? 'Focus' : 'Archive';
			await run(locals.env.DB, "UPDATE outreach SET priority = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?", next, row.id);
			return { action: 'priority', summary: `${next === 'Focus' ? 'Moved to Priority' : 'Removed from Priority'}: ${label}` };
		}),
	save: ({ params, request, locals }) =>
		withEdit(params, locals, async (row, label) => {
			const { values, error: bad } = readOutreach(await readForm(request));
			if (bad) redirect(303, `/outreach/${row.id}?edit=1&error=${bad}`);
			await saveOutreach(locals.env.DB, row.id, values);
			return { action: 'save', summary: `Edited ${values.organization || values.name || label}` };
		}),
	link: ({ params, request, locals }) =>
		withEdit(params, locals, async (row, label) => {
			const form = await readForm(request);
			const kind = str(form.kind, 16);
			if (kind !== 'email' && kind !== 'file') redirect(303, `/outreach/${row.id}?error=missing`);
			const batch: { ref_id: string; label: string }[] = [];
			if (form.items) {
				try {
					for (const it of JSON.parse(String(form.items))) {
						const ref_id = str(it?.ref_id, 200).trim();
						if (ref_id) batch.push({ ref_id, label: str(it?.label, 200).trim() });
					}
				} catch {}
			} else if (str(form.ref_id, 200).trim()) {
				batch.push({ ref_id: str(form.ref_id, 200).trim(), label: str(form.label, 200).trim() });
			}
			if (!batch.length) redirect(303, `/outreach/${row.id}?error=missing`);
			for (const item of batch) await run(locals.env.DB, 'INSERT OR IGNORE INTO outreach_links (outreach_id, kind, ref_id, label) VALUES (?, ?, ?, ?)', row.id, kind, item.ref_id, item.label);
			return {
				action: 'link',
				summary: `Linked ${batch.length} ${kind}${batch.length === 1 ? '' : 's'} on ${label}`,
				jsonRes: (request.headers.get('accept') ?? '').includes('application/json') ? json({ ok: true, count: batch.length }) : undefined
			};
		}),
	unlink: ({ params, request, locals }) =>
		withEdit(params, locals, async (row, label) => {
			const linkId = id((await readForm(request)).link_id);
			if (!linkId) return null;
			const removed = await first<{ kind: string; label: string; ref_id: string }>(locals.env.DB, 'SELECT kind, label, ref_id FROM outreach_links WHERE id = ? AND outreach_id = ?', linkId, row.id);
			await run(locals.env.DB, 'DELETE FROM outreach_links WHERE id = ? AND outreach_id = ?', linkId, row.id);
			return { action: 'unlink', summary: `Unlinked ${removed?.kind ?? 'item'} "${removed?.label || removed?.ref_id || linkId}" from ${label}` };
		}),
	savePerson: ({ params, request, locals }) =>
		withEdit(params, locals, async (row, label) => {
			const f = await readForm(request);
			const sid = id(f.person_id);
			const vals = [str(f.name, 200).trim(), str(f.role, 160).trim(), str(f.email, 200).trim().toLowerCase(), str(f.notes, 2000).trim()];
			if (!vals[0] && !vals[2]) redirect(303, `/outreach/${row.id}?error=missing`);
			await upsertSub(locals.env.DB, 'outreach_people', ['name', 'role', 'email', 'notes'], vals, row.id, sid);
			return { action: sid ? 'edit_person' : 'add_person', summary: `${sid ? 'Updated' : 'Added'} person ${vals[0] || vals[2]} on ${label}` };
		}),
	deletePerson: delSub('outreach_people', 'person_id', 'delete_person', 'Removed person from'),
	saveRequest: ({ params, request, locals }) =>
		withEdit(params, locals, async (row, label) => {
			const f = await readForm(request);
			const sid = id(f.request_id);
			const vals = [str(f.title, 200).trim(), str(f.amount, 120).trim(), str(f.status, 80).trim(), str(f.notes, 2000).trim()];
			if (vals.every((v) => !v)) redirect(303, `/outreach/${row.id}?error=missing`);
			await upsertSub(locals.env.DB, 'outreach_requests', ['title', 'amount', 'status', 'notes'], vals, row.id, sid);
			return { action: sid ? 'edit_request' : 'add_request', summary: `${sid ? 'Updated' : 'Added'} request "${vals[0] || vals[1]}" on ${label}` };
		}),
	deleteRequest: delSub('outreach_requests', 'request_id', 'delete_request', 'Deleted request on'),
	saveMeeting: ({ params, request, locals }) =>
		withEdit(params, locals, async (row, label) => {
			const f = await readForm(request);
			const sid = id(f.meeting_id);
			const vals = [str(f.meeting_date, 20).trim(), str(f.location, 200).trim(), str(f.attendees, 400).trim(), str(f.summary, 5000).trim()];
			if (vals.every((v) => !v)) redirect(303, `/outreach/${row.id}?error=missing`);
			await upsertSub(locals.env.DB, 'outreach_meetings', ['meeting_date', 'location', 'attendees', 'summary'], vals, row.id, sid);
			return { action: sid ? 'edit_meeting' : 'add_meeting', summary: `${sid ? 'Updated' : 'Logged'} meeting (${vals[0] || 'undated'}) on ${label}` };
		}),
	deleteMeeting: delSub('outreach_meetings', 'meeting_id', 'delete_meeting', 'Deleted meeting log on'),
	restore: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const targetId = id(params.id) ?? 0;
		const historyId = id((await readForm(request)).history_id);
		if (!historyId) redirect(303, `/outreach/${targetId}?error=missing`);
		const hist = await first<{ before_json: string }>(env.DB, "SELECT before_json FROM edit_history WHERE id = ? AND entity_type = 'outreach' AND entity_id = ?", historyId, String(targetId));
		if (!hist?.before_json) redirect(303, `/outreach/${targetId}?error=missing`);
		await restoreOutreachSnapshot(env.DB, targetId, JSON.parse(hist.before_json) as OutreachSnapshot, viewer);
		redirect(303, `/outreach/${targetId}?ok=saved`);
	},
	delete: ({ params, locals }) =>
		withEdit(params, locals, async (row, label) => {
			await deleteOutreach(locals.env.DB, row.id);
			return { action: 'delete', summary: `Deleted ${label}`, afterNull: true, redirectTo: '/outreach?ok=deleted' };
		})
};
