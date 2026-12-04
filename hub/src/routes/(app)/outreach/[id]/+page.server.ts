import { error, json, redirect } from '@sveltejs/kit';
import { backlinksFor } from '$lib/server/backlinks';
import { all, run } from '$lib/server/db';
import { earliestThreadDate } from '$lib/server/email-date';
import { id, readForm, str } from '$lib/server/form';
import { deleteOutreach, linkHref, outreachById, outreachOptions, readOutreach, saveOutreach, type OutreachPerson, type OutreachRequest } from '$lib/server/outreach';
import { businessOnly } from '$lib/server/perm';
import type { Actions, PageServerLoad } from './$types';

export type LinkedEmail = { id: number; subject: string; sender: string; first_on: string; last_at: string; link_id: number | null };
export type LinkedFile = { key: string; name: string; media_type: string; size: number; link_id: number | null };
export type OutreachMeeting = {
	id: number;
	meeting_date: string;
	location: string;
	attendees: string;
	summary: string;
	created_at: string;
};
export type OutreachDiscussion = {
	id: number;
	platform: string;
	title: string;
	participants: string;
	started_on: string;
	url: string;
	transcript: string;
	created_at: string;
};

export const load: PageServerLoad = async ({ params, locals: { env, viewer } }) => {
	businessOnly(viewer);
	const row = await outreachById(env.DB, id(params.id) ?? 0);
	if (!row) error(404, 'Not found');

	const [options, linkRows, people, requests, meetings, discussions, backlinks] = await Promise.all([
		outreachOptions(env.DB),
		all<{ id: number; kind: 'email' | 'file'; ref_id: string; label: string }>(
			env.DB,
			'SELECT id, kind, ref_id, label FROM outreach_links WHERE outreach_id = ? ORDER BY id DESC',
			row.id
		).catch(() => []),
		all<OutreachPerson>(
			env.DB,
			`SELECT id, outreach_id, name, role, email, notes, created_at
			 FROM outreach_people
			 WHERE outreach_id = ?
			 ORDER BY id ASC`,
			row.id
		).catch(() => []),
		all<OutreachRequest>(
			env.DB,
			`SELECT id, outreach_id, title, amount, status, notes, created_at
			 FROM outreach_requests
			 WHERE outreach_id = ?
			 ORDER BY id ASC`,
			row.id
		).catch(() => []),
		all<OutreachMeeting>(
			env.DB,
			`SELECT id, meeting_date, location, attendees, summary, created_at
			 FROM outreach_meetings
			 WHERE outreach_id = ?
			 ORDER BY meeting_date DESC, id DESC`,
			row.id
		).catch(() => []),
		all<OutreachDiscussion>(
			env.DB,
			`SELECT id, platform, title, participants, started_on, url, transcript, created_at
			 FROM outreach_discussions
			 WHERE outreach_id = ?
			 ORDER BY started_on DESC, id DESC`,
			row.id
		).catch(() => []),
		backlinksFor(env.DB, viewer, `/outreach/${row.id}`)
	]);

	// Also auto-detect any /email/<id> or /files/<key> references already pasted into Notes so nothing gets lost.
	const emailLinkMap = new Map<number, number | null>();
	const fileLinkMap = new Map<string, number | null>();
	for (const l of linkRows) {
		if (l.kind === 'email' && /^\d+$/.test(l.ref_id)) emailLinkMap.set(Number(l.ref_id), l.id);
		else if (l.kind === 'file' && l.ref_id) fileLinkMap.set(l.ref_id, l.id);
	}
	for (const m of (row.notes ?? '').matchAll(/\/email\/(\d+)/g)) {
		const eid = Number(m[1]);
		if (!emailLinkMap.has(eid)) emailLinkMap.set(eid, null);
	}
	for (const m of (row.notes ?? '').matchAll(/\/files\/([^)\s?#]+)/g)) {
		const key = decodeURIComponent(m[1]);
		if (key && !fileLinkMap.has(key)) fileLinkMap.set(key, null);
	}

	// Resolve any merged threads to their canonical thread id.
	const rawEmailIds = [...emailLinkMap.keys()];
	const mergedRows = rawEmailIds.length
		? await all<{ id: number; target_id: number }>(
				env.DB,
				`SELECT id, COALESCE(merged_into, id) AS target_id FROM inbox_threads WHERE id IN (${rawEmailIds.map(() => '?').join(', ')})`,
				...rawEmailIds
			).catch(() => [])
		: [];
	const canonicalLinkMap = new Map<number, number | null>();
	for (const [origId, linkId] of emailLinkMap) {
		const target = mergedRows.find((m) => m.id === origId)?.target_id ?? origId;
		if (!canonicalLinkMap.has(target) || canonicalLinkMap.get(target) === null) {
			canonicalLinkMap.set(target, linkId);
		}
	}

	const emailIds = [...canonicalLinkMap.keys()];
	const fileKeys = [...fileLinkMap.keys()];

	const [emailsRaw, emailMsgs, filesRaw] = await Promise.all([
		emailIds.length
			? all<{ id: number; subject: string; last_at: string; sender: string }>(
					env.DB,
					`SELECT t.id, t.subject, t.last_at,
					        COALESCE((SELECT COALESCE(NULLIF(m.from_name, ''), m.from_email) FROM inbox_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1), '') AS sender
					 FROM inbox_threads t
					 WHERE t.id IN (${emailIds.map(() => '?').join(', ')})`,
					...emailIds
				).catch(() => [])
			: Promise.resolve([]),
		emailIds.length
			? all<{ thread_id: number; created_at: string; text: string }>(
					env.DB,
					`SELECT thread_id, created_at, text FROM inbox_messages
					 WHERE thread_id IN (${emailIds.map(() => '?').join(', ')})`,
					...emailIds
				).catch(() => [])
			: Promise.resolve([]),
		fileKeys.length
			? all<{ key: string; name: string; media_type: string; size: number }>(
					env.DB,
					`SELECT key, name, media_type, size FROM club_files
					 WHERE removed_at = '' AND key IN (${fileKeys.map(() => '?').join(', ')})
					 ORDER BY updated_at DESC`,
					...fileKeys
				).catch(() => [])
			: Promise.resolve([])
	]);

	const msgsByThread = new Map<number, { created_at: string; text: string }[]>();
	for (const m of emailMsgs) {
		const list = msgsByThread.get(m.thread_id) ?? [];
		list.push(m);
		msgsByThread.set(m.thread_id, list);
	}

	const linkedEmails: LinkedEmail[] = emailsRaw
		.map((e) => ({
			...e,
			first_on: earliestThreadDate(msgsByThread.get(e.id) ?? [], e.last_at),
			link_id: canonicalLinkMap.get(e.id) ?? null
		}))
		.sort((a, b) => (b.first_on || b.last_at).localeCompare(a.first_on || a.last_at));
	const linkedFiles: LinkedFile[] = filesRaw.map((f) => ({
		...f,
		link_id: fileLinkMap.get(f.key) ?? null
	}));

	return {
		title: row.organization || row.name,
		active: 'teams' as const,
		zone: env.TIMEZONE,
		row,
		href: linkHref(row.link),
		options,
		people,
		requests,
		meetings,
		discussions,
		linkedEmails,
		linkedFiles,
		backlinks
	};
};

export const actions: Actions = {
	save: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		const { values, error: bad } = readOutreach(await readForm(request));
		if (bad) redirect(303, `/outreach/${row.id}?edit=1&error=${bad}`);
		await saveOutreach(env.DB, row.id, values);
		redirect(303, `/outreach/${row.id}?ok=saved`);
	},
	link: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		const form = await readForm(request);
		const kind = str(form.kind, 16);
		if (kind !== 'email' && kind !== 'file') {
			redirect(303, `/outreach/${row.id}?error=missing`);
		}
		const batch: { ref_id: string; label: string }[] = [];
		if (form.items) {
			try {
				const parsed = JSON.parse(String(form.items));
				if (Array.isArray(parsed)) {
					for (const it of parsed) {
						const refId = str(it?.ref_id, 200).trim();
						if (refId) batch.push({ ref_id: refId, label: str(it?.label, 200).trim() });
					}
				}
			} catch {
				// ignore malformed json
			}
		} else {
			const refId = str(form.ref_id, 200).trim();
			if (refId) batch.push({ ref_id: refId, label: str(form.label, 200).trim() });
		}
		if (!batch.length) {
			redirect(303, `/outreach/${row.id}?error=missing`);
		}
		for (const item of batch) {
			await run(
				env.DB,
				`INSERT OR IGNORE INTO outreach_links (outreach_id, kind, ref_id, label) VALUES (?, ?, ?, ?)`,
				row.id,
				kind,
				item.ref_id,
				item.label
			);
		}
		if ((request.headers.get('accept') ?? '').includes('application/json')) {
			return json({ ok: true, count: batch.length });
		}
		redirect(303, `/outreach/${row.id}?ok=saved`);
	},
	unlink: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		const form = await readForm(request);
		const linkId = id(form.link_id);
		if (linkId) {
			await run(env.DB, 'DELETE FROM outreach_links WHERE id = ? AND outreach_id = ?', linkId, row.id);
		}
		redirect(303, `/outreach/${row.id}?ok=saved`);
	},
	savePerson: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		const form = await readForm(request);
		const personId = id(form.person_id);
		const name = str(form.name, 200).trim();
		const role = str(form.role, 160).trim();
		const email = str(form.email, 200).trim().toLowerCase();
		const notes = str(form.notes, 2000).trim();
		if (!name && !email) {
			redirect(303, `/outreach/${row.id}?error=missing`);
		}
		if (personId) {
			await run(
				env.DB,
				`UPDATE outreach_people
				 SET name = ?, role = ?, email = ?, notes = ?,
				     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
				 WHERE id = ? AND outreach_id = ?`,
				name,
				role,
				email,
				notes,
				personId,
				row.id
			);
		} else {
			await run(
				env.DB,
				`INSERT INTO outreach_people (outreach_id, name, role, email, notes)
				 VALUES (?, ?, ?, ?, ?)`,
				row.id,
				name,
				role,
				email,
				notes
			);
		}
		redirect(303, `/outreach/${row.id}?ok=saved`);
	},
	deletePerson: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		const form = await readForm(request);
		const personId = id(form.person_id);
		if (personId) {
			await run(env.DB, 'DELETE FROM outreach_people WHERE id = ? AND outreach_id = ?', personId, row.id);
		}
		redirect(303, `/outreach/${row.id}?ok=saved`);
	},
	saveRequest: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		const form = await readForm(request);
		const requestId = id(form.request_id);
		const title = str(form.title, 200).trim();
		const amount = str(form.amount, 120).trim();
		const status = str(form.status, 80).trim();
		const notes = str(form.notes, 2000).trim();
		if (!title && !amount && !status && !notes) {
			redirect(303, `/outreach/${row.id}?error=missing`);
		}
		if (requestId) {
			await run(
				env.DB,
				`UPDATE outreach_requests
				 SET title = ?, amount = ?, status = ?, notes = ?,
				     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
				 WHERE id = ? AND outreach_id = ?`,
				title,
				amount,
				status,
				notes,
				requestId,
				row.id
			);
		} else {
			await run(
				env.DB,
				`INSERT INTO outreach_requests (outreach_id, title, amount, status, notes)
				 VALUES (?, ?, ?, ?, ?)`,
				row.id,
				title,
				amount,
				status,
				notes
			);
		}
		redirect(303, `/outreach/${row.id}?ok=saved`);
	},
	deleteRequest: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		const form = await readForm(request);
		const requestId = id(form.request_id);
		if (requestId) {
			await run(env.DB, 'DELETE FROM outreach_requests WHERE id = ? AND outreach_id = ?', requestId, row.id);
		}
		redirect(303, `/outreach/${row.id}?ok=saved`);
	},
	saveMeeting: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		const form = await readForm(request);
		const meetingId = id(form.meeting_id);
		const meetingDate = str(form.meeting_date, 20).trim();
		const location = str(form.location, 200).trim();
		const attendees = str(form.attendees, 400).trim();
		const summary = str(form.summary, 5000).trim();
		if (!meetingDate && !location && !attendees && !summary) {
			redirect(303, `/outreach/${row.id}?error=missing`);
		}
		if (meetingId) {
			await run(
				env.DB,
				`UPDATE outreach_meetings
				 SET meeting_date = ?, location = ?, attendees = ?, summary = ?,
				     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
				 WHERE id = ? AND outreach_id = ?`,
				meetingDate,
				location,
				attendees,
				summary,
				meetingId,
				row.id
			);
		} else {
			await run(
				env.DB,
				`INSERT INTO outreach_meetings (outreach_id, meeting_date, location, attendees, summary)
				 VALUES (?, ?, ?, ?, ?)`,
				row.id,
				meetingDate,
				location,
				attendees,
				summary
			);
		}
		redirect(303, `/outreach/${row.id}?ok=saved`);
	},
	deleteMeeting: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		const form = await readForm(request);
		const meetingId = id(form.meeting_id);
		if (meetingId) {
			await run(env.DB, 'DELETE FROM outreach_meetings WHERE id = ? AND outreach_id = ?', meetingId, row.id);
		}
		redirect(303, `/outreach/${row.id}?ok=saved`);
	},
	saveDiscussion: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		const form = await readForm(request);
		const discussionId = id(form.discussion_id);
		const platform = str(form.platform, 80).trim();
		const title = str(form.title, 300).trim();
		const participants = str(form.participants, 400).trim();
		const startedOn = str(form.started_on, 20).trim();
		const url = linkHref(str(form.url, 600).trim());
		const transcript = str(form.transcript, 30_000).trim();
		if (!title && !transcript) {
			redirect(303, `/outreach/${row.id}?error=missing`);
		}
		if (discussionId) {
			await run(
				env.DB,
				`UPDATE outreach_discussions
				 SET platform = ?, title = ?, participants = ?, started_on = ?, url = ?, transcript = ?,
				     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
				 WHERE id = ? AND outreach_id = ?`,
				platform,
				title,
				participants,
				startedOn,
				url,
				transcript,
				discussionId,
				row.id
			);
		} else {
			await run(
				env.DB,
				`INSERT INTO outreach_discussions (outreach_id, platform, title, participants, started_on, url, transcript)
				 VALUES (?, ?, ?, ?, ?, ?, ?)`,
				row.id,
				platform,
				title,
				participants,
				startedOn,
				url,
				transcript
			);
		}
		redirect(303, `/outreach/${row.id}?ok=saved`);
	},
	deleteDiscussion: async ({ params, request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		const form = await readForm(request);
		const discussionId = id(form.discussion_id);
		if (discussionId) {
			await run(env.DB, 'DELETE FROM outreach_discussions WHERE id = ? AND outreach_id = ?', discussionId, row.id);
		}
		redirect(303, `/outreach/${row.id}?ok=saved`);
	},
	delete: async ({ params, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const row = await outreachById(env.DB, id(params.id) ?? 0);
		if (!row) error(404, 'Not found');
		await deleteOutreach(env.DB, row.id);
		redirect(303, '/outreach?ok=deleted');
	}
};
