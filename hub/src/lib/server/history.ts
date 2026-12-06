import { all, first, run } from './db.ts';
import type { Outreach, OutreachPerson, OutreachRequest } from './outreach.ts';

export type EditHistoryRow = {
	id: number;
	entity_type: string;
	entity_id: string;
	action: string;
	summary: string;
	before_json: string;
	after_json: string;
	editor_id: number | null;
	editor_name: string;
	created_at: string;
};

export type EditorRef = { id?: number | null; name?: string | null } | null | undefined;

/** Append one immutable edit record with before/after JSON snapshots. Never throws to avoid blocking writes. */
export async function recordEdit(
	db: D1Database,
	entry: {
		entityType: string;
		entityId: string | number;
		action: string;
		summary: string;
		before?: unknown;
		after?: unknown;
		editor?: EditorRef;
		/**
		 * For pages that save as you type: a save by the same person on the same thing within this
		 * many minutes of their last one updates that record, so an hour of notes is one entry.
		 */
		mergeMinutes?: number;
	}
): Promise<void> {
	try {
		const beforeJson = entry.before !== undefined ? JSON.stringify(entry.before) : '';
		const afterJson = entry.after !== undefined ? JSON.stringify(entry.after) : '';
		if (entry.mergeMinutes) {
			const last = await first<{ id: number }>(
				db,
				`SELECT id FROM edit_history
				 WHERE entity_type = ? AND entity_id = ? AND summary = ? AND editor_id IS ?
				   AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)
				 ORDER BY id DESC LIMIT 1`,
				entry.entityType,
				String(entry.entityId),
				entry.summary.slice(0, 300),
				entry.editor?.id ?? null,
				`-${entry.mergeMinutes} minutes`
			);
			if (last) {
				await run(db, `UPDATE edit_history SET after_json = ?, created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, afterJson, last.id);
				return;
			}
		}
		await run(
			db,
			`INSERT INTO edit_history (entity_type, entity_id, action, summary, before_json, after_json, editor_id, editor_name)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			entry.entityType,
			String(entry.entityId),
			entry.action,
			entry.summary.slice(0, 300),
			beforeJson,
			afterJson,
			entry.editor?.id ?? null,
			(entry.editor?.name ?? '').slice(0, 120)
		);
	} catch (err) {
		console.error('[edit_history] failed to record', entry.entityType, entry.entityId, err);
	}
}

export async function listEntityHistory(db: D1Database, entityType: string, entityId: string | number, limit = 40): Promise<EditHistoryRow[]> {
	return all<EditHistoryRow>(
		db,
		`SELECT id, entity_type, entity_id, action, summary, before_json, after_json, editor_id, editor_name, created_at
		 FROM edit_history
		 WHERE entity_type = ? AND entity_id = ?
		 ORDER BY id DESC
		 LIMIT ?`,
		entityType,
		String(entityId),
		limit
	).catch(() => []);
}

export async function listRecentHistory(db: D1Database, limit = 120): Promise<EditHistoryRow[]> {
	return all<EditHistoryRow>(
		db,
		`SELECT id, entity_type, entity_id, action, summary, before_json, after_json, editor_id, editor_name, created_at
		 FROM edit_history
		 ORDER BY id DESC
		 LIMIT ?`,
		limit
	).catch(() => []);
}

export type OutreachSnapshot = {
	row: Outreach;
	people: Pick<OutreachPerson, 'name' | 'role' | 'email' | 'notes'>[];
	requests: Pick<OutreachRequest, 'title' | 'amount' | 'status' | 'notes'>[];
	meetings: { meeting_date: string; location: string; attendees: string; summary: string }[];
	links: { kind: 'email' | 'file'; ref_id: string; label: string }[];
};

/** Capture the full state of one outreach record + all related people, requests, meetings, and links. */
export async function snapshotOutreach(db: D1Database, outreachId: number): Promise<OutreachSnapshot | null> {
	const row = await first<Outreach>(db, 'SELECT * FROM outreach WHERE id = ?', outreachId);
	if (!row) return null;
	const [people, requests, meetings, links] = await Promise.all([
		all<Pick<OutreachPerson, 'name' | 'role' | 'email' | 'notes'>>(
			db,
			'SELECT name, role, email, notes FROM outreach_people WHERE outreach_id = ? ORDER BY id ASC',
			outreachId
		).catch(() => []),
		all<Pick<OutreachRequest, 'title' | 'amount' | 'status' | 'notes'>>(
			db,
			'SELECT title, amount, status, notes FROM outreach_requests WHERE outreach_id = ? ORDER BY id ASC',
			outreachId
		).catch(() => []),
		all<{ meeting_date: string; location: string; attendees: string; summary: string }>(
			db,
			'SELECT meeting_date, location, attendees, summary FROM outreach_meetings WHERE outreach_id = ? ORDER BY id ASC',
			outreachId
		).catch(() => []),
		all<{ kind: 'email' | 'file'; ref_id: string; label: string }>(
			db,
			'SELECT kind, ref_id, label FROM outreach_links WHERE outreach_id = ? ORDER BY id ASC',
			outreachId
		).catch(() => [])
	]);
	return { row, people, requests, meetings, links };
}

/** Restore an outreach record and all of its people, requests, meetings, and links from a saved snapshot. */
export async function restoreOutreachSnapshot(
	db: D1Database,
	outreachId: number,
	snapshot: OutreachSnapshot,
	editor?: EditorRef
): Promise<boolean> {
	if (!snapshot?.row) return false;
	const before = await snapshotOutreach(db, outreachId);
	const r = snapshot.row;
	if (before) {
		await run(
			db,
			`UPDATE outreach
			 SET organization = ?, name = ?, scope = ?, kind = ?, region = ?, email = ?, phone = ?, link = ?,
			     purpose = ?, owner = ?, status = ?, priority = ?, amount = ?, outcome = ?, notes = ?, source = ?,
			     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
			 WHERE id = ?`,
			r.organization ?? '',
			r.name ?? '',
			r.scope ?? '',
			r.kind ?? '',
			r.region ?? '',
			r.email ?? '',
			r.phone ?? '',
			r.link ?? '',
			r.purpose ?? '',
			r.owner ?? '',
			r.status ?? '',
			r.priority ?? '',
			r.amount ?? '',
			r.outcome ?? '',
			r.notes ?? '',
			r.source ?? '',
			outreachId
		);
	} else {
		await run(
			db,
			`INSERT INTO outreach (id, organization, name, scope, kind, region, email, phone, link, purpose, owner, status, priority, amount, outcome, notes, source)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			outreachId,
			r.organization ?? '',
			r.name ?? '',
			r.scope ?? '',
			r.kind ?? '',
			r.region ?? '',
			r.email ?? '',
			r.phone ?? '',
			r.link ?? '',
			r.purpose ?? '',
			r.owner ?? '',
			r.status ?? '',
			r.priority ?? '',
			r.amount ?? '',
			r.outcome ?? '',
			r.notes ?? '',
			r.source ?? ''
		);
	}

	await run(db, 'DELETE FROM outreach_people WHERE outreach_id = ?', outreachId);
	for (const p of snapshot.people ?? []) {
		await run(
			db,
			'INSERT INTO outreach_people (outreach_id, name, role, email, notes) VALUES (?, ?, ?, ?, ?)',
			outreachId,
			p.name ?? '',
			p.role ?? '',
			p.email ?? '',
			p.notes ?? ''
		);
	}

	await run(db, 'DELETE FROM outreach_requests WHERE outreach_id = ?', outreachId);
	for (const req of snapshot.requests ?? []) {
		await run(
			db,
			'INSERT INTO outreach_requests (outreach_id, title, amount, status, notes) VALUES (?, ?, ?, ?, ?)',
			outreachId,
			req.title ?? '',
			req.amount ?? '',
			req.status ?? '',
			req.notes ?? ''
		);
	}

	await run(db, 'DELETE FROM outreach_meetings WHERE outreach_id = ?', outreachId);
	for (const m of snapshot.meetings ?? []) {
		await run(
			db,
			'INSERT INTO outreach_meetings (outreach_id, meeting_date, location, attendees, summary) VALUES (?, ?, ?, ?, ?)',
			outreachId,
			m.meeting_date ?? '',
			m.location ?? '',
			m.attendees ?? '',
			m.summary ?? ''
		);
	}

	await run(db, 'DELETE FROM outreach_links WHERE outreach_id = ?', outreachId);
	for (const l of snapshot.links ?? []) {
		await run(
			db,
			'INSERT OR IGNORE INTO outreach_links (outreach_id, kind, ref_id, label) VALUES (?, ?, ?, ?)',
			outreachId,
			l.kind,
			l.ref_id,
			l.label ?? ''
		);
	}

	const after = await snapshotOutreach(db, outreachId);
	await recordEdit(db, {
		entityType: 'outreach',
		entityId: outreachId,
		action: 'restore',
		summary: `Restored ${r.organization || r.name || `contact #${outreachId}`}`,
		before,
		after,
		editor
	});
	return true;
}
