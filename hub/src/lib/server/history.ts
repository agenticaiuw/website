import { all, first, run } from './db.ts';
import type { Outreach, OutreachPerson, OutreachRequest } from './outreach.ts';

export type EditHistoryRow = {
	id: number; entity_type: string; entity_id: string; action: string; summary: string;
	before_json: string; after_json: string; editor_id: number | null; editor_name: string; created_at: string;
};
export type EditorRef = { id?: number | null; name?: string | null } | null | undefined;

export async function recordEdit(
	db: D1Database,
	entry: { entityType: string; entityId: string | number; action: string; summary: string; before?: unknown; after?: unknown; editor?: EditorRef; mergeMinutes?: number }
): Promise<void> {
	try {
		const beforeJson = entry.before !== undefined ? JSON.stringify(entry.before) : '';
		const afterJson = entry.after !== undefined ? JSON.stringify(entry.after) : '';
		const summary = entry.summary.slice(0, 300);
		if (entry.mergeMinutes) {
			const last = await first<{ id: number }>(
				db,
				"SELECT id FROM edit_history WHERE entity_type = ? AND entity_id = ? AND summary = ? AND editor_id IS ? AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?) ORDER BY id DESC LIMIT 1",
				entry.entityType, String(entry.entityId), summary, entry.editor?.id ?? null, `-${entry.mergeMinutes} minutes`
			);
			if (last) {
				await run(db, "UPDATE edit_history SET after_json = ?, created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?", afterJson, last.id);
				return;
			}
		}
		await run(
			db,
			'INSERT INTO edit_history (entity_type, entity_id, action, summary, before_json, after_json, editor_id, editor_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
			entry.entityType, String(entry.entityId), entry.action, summary, beforeJson, afterJson, entry.editor?.id ?? null, (entry.editor?.name ?? '').slice(0, 120)
		);
	} catch (err) {
		console.error('[edit_history] failed to record', entry.entityType, entry.entityId, err);
	}
}

export const listEntityHistory = (db: D1Database, entityType: string, entityId: string | number, limit = 40): Promise<EditHistoryRow[]> =>
	all<EditHistoryRow>(db, 'SELECT id, entity_type, entity_id, action, summary, before_json, after_json, editor_id, editor_name, created_at FROM edit_history WHERE entity_type = ? AND entity_id = ? ORDER BY id DESC LIMIT ?', entityType, String(entityId), limit).catch(() => []);

export const listRecentHistory = (db: D1Database, limit = 120): Promise<EditHistoryRow[]> =>
	all<EditHistoryRow>(db, 'SELECT id, entity_type, entity_id, action, summary, before_json, after_json, editor_id, editor_name, created_at FROM edit_history ORDER BY id DESC LIMIT ?', limit).catch(() => []);

export type OutreachSnapshot = {
	row: Outreach;
	people: Pick<OutreachPerson, 'name' | 'role' | 'email' | 'notes'>[];
	requests: Pick<OutreachRequest, 'title' | 'amount' | 'status' | 'notes'>[];
	meetings: { meeting_date: string; location: string; attendees: string; summary: string }[];
	links: { kind: 'email' | 'file'; ref_id: string; label: string }[];
};

const OUTREACH_COLS = ['organization', 'name', 'scope', 'kind', 'region', 'email', 'phone', 'link', 'purpose', 'owner', 'status', 'priority', 'amount', 'outcome', 'notes', 'source'] as const;

export async function snapshotOutreach(db: D1Database, outreachId: number): Promise<OutreachSnapshot | null> {
	const row = await first<Outreach>(db, 'SELECT * FROM outreach WHERE id = ?', outreachId);
	if (!row) return null;
	const [people, requests, meetings, links] = await Promise.all([
		all<OutreachSnapshot['people'][number]>(db, 'SELECT name, role, email, notes FROM outreach_people WHERE outreach_id = ? ORDER BY id ASC', outreachId).catch(() => []),
		all<OutreachSnapshot['requests'][number]>(db, 'SELECT title, amount, status, notes FROM outreach_requests WHERE outreach_id = ? ORDER BY id ASC', outreachId).catch(() => []),
		all<OutreachSnapshot['meetings'][number]>(db, 'SELECT meeting_date, location, attendees, summary FROM outreach_meetings WHERE outreach_id = ? ORDER BY id ASC', outreachId).catch(() => []),
		all<OutreachSnapshot['links'][number]>(db, 'SELECT kind, ref_id, label FROM outreach_links WHERE outreach_id = ? ORDER BY id ASC', outreachId).catch(() => [])
	]);
	return { row, people, requests, meetings, links };
}

export async function restoreOutreachSnapshot(db: D1Database, outreachId: number, snapshot: OutreachSnapshot, editor?: EditorRef): Promise<boolean> {
	if (!snapshot?.row) return false;
	const before = await snapshotOutreach(db, outreachId);
	const r = snapshot.row;
	const vals = OUTREACH_COLS.map((k) => r[k] ?? '');
	if (before) {
		await run(db, `UPDATE outreach SET ${OUTREACH_COLS.map((c) => `${c} = ?`).join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, ...vals, outreachId);
	} else {
		await run(db, `INSERT INTO outreach (id, ${OUTREACH_COLS.join(', ')}) VALUES (?, ${OUTREACH_COLS.map(() => '?').join(', ')})`, outreachId, ...vals);
	}
	await run(db, 'DELETE FROM outreach_people WHERE outreach_id = ?', outreachId);
	for (const p of snapshot.people ?? []) await run(db, 'INSERT INTO outreach_people (outreach_id, name, role, email, notes) VALUES (?, ?, ?, ?, ?)', outreachId, p.name ?? '', p.role ?? '', p.email ?? '', p.notes ?? '');
	await run(db, 'DELETE FROM outreach_requests WHERE outreach_id = ?', outreachId);
	for (const q of snapshot.requests ?? []) await run(db, 'INSERT INTO outreach_requests (outreach_id, title, amount, status, notes) VALUES (?, ?, ?, ?, ?)', outreachId, q.title ?? '', q.amount ?? '', q.status ?? '', q.notes ?? '');
	await run(db, 'DELETE FROM outreach_meetings WHERE outreach_id = ?', outreachId);
	for (const m of snapshot.meetings ?? []) await run(db, 'INSERT INTO outreach_meetings (outreach_id, meeting_date, location, attendees, summary) VALUES (?, ?, ?, ?, ?)', outreachId, m.meeting_date ?? '', m.location ?? '', m.attendees ?? '', m.summary ?? '');
	await run(db, 'DELETE FROM outreach_links WHERE outreach_id = ?', outreachId);
	for (const l of snapshot.links ?? []) await run(db, 'INSERT OR IGNORE INTO outreach_links (outreach_id, kind, ref_id, label) VALUES (?, ?, ?, ?)', outreachId, l.kind, l.ref_id, l.label ?? '');
	await recordEdit(db, {
		entityType: 'outreach', entityId: outreachId, action: 'restore',
		summary: `Restored ${r.organization || r.name || `contact #${outreachId}`}`,
		before, after: await snapshotOutreach(db, outreachId), editor
	});
	return true;
}

// ---------- Human-readable labels for automatic POST /path edit-history rows ----------

export type RefType = 'task' | 'board_task' | 'meeting' | 'team' | 'person' | 'email';
export type Ref = { type: RefType; id: string };
export type HistoryLabel = { text: string; of?: Ref; name?: string; detail?: string; about?: Ref };

const RAW = /^(POST|PUT|PATCH|DELETE) (\/[^?]*)(?:\?\/([\w-]+))?$/;
export const isRawSummary = (summary: string) => RAW.test(summary);
const isId = (s: string | undefined): s is string => !!s && /^\d+$/.test(s);

const MEETING_WORDS: Record<string, string> = {
	agenda: 'Edited the agenda', announce: 'Emailed everyone about a meeting', attendance: 'Took attendance',
	'check-in': 'Checked in', checklist: 'Edited the checklist', decisions: 'Edited the decisions',
	summary: 'Edited the summary', update: 'Wrote an update'
};
const EMAIL_ACTIONS: Record<string, string> = {
	send: 'Sent a reply', schedule: 'Scheduled a reply', cancel: 'Cancelled a scheduled reply',
	done: 'Marked an email done', reopen: 'Reopened an email', unread: 'Marked an email unread'
};

export function labelFor(summary: string, payload: Record<string, unknown> = {}): HistoryLabel | null {
	const m = RAW.exec(summary);
	if (!m) return null;
	const [head, a, b, c, d] = m[2].split('/').filter(Boolean);
	const action = m[3] ?? '';
	const text = (key: string) => (typeof payload[key] === 'string' ? (payload[key] as string).trim().replace(/\s+/g, ' ').slice(0, 200) : '');
	const person = (id: string | undefined): Ref | undefined => (isId(id) ? { type: 'person', id } : undefined);

	if (head === 'tasks' || (head === 'api' && a === 'app' && b === 'tasks')) {
		const [id, step] = head === 'api' ? [c, d] : [a, b];
		if (id === 'bulk' || (!id && action === 'bulk')) {
			const op = text('op');
			return { text: op === 'done' ? 'Marked several tasks done' : op === 'drop' ? 'Dropped several tasks' : op === 'due' ? 'Moved the due date of several tasks' : 'Changed several tasks' };
		}
		if (!id) return { text: 'Created a task', name: text('title') };
		const of: Ref = { type: 'task', id };
		if (!step) return { text: 'Edited a task', of };
		if (step === 'status') {
			const st = text('status');
			return { text: st === 'done' ? 'Marked done' : st === 'open' ? 'Marked not done' : st === 'dropped' ? 'Dropped a task' : 'Changed a task', of };
		}
		if (step === 'comment') return { text: 'Commented on a task', of, detail: text('body') };
		if (step === 'remind') return { text: 'Sent a reminder', of, detail: text('message') };
		return { text: step === 'remove' ? 'Took someone off a task' : step === 'board-move' ? 'Moved a task' : 'Changed a task', of };
	}
	if (head === 'board-tasks' && a) {
		const of: Ref = { type: 'board_task', id: a };
		if (b === 'comment') return { text: 'Commented on a team task', of, detail: text('body') };
		if (b === 'move') {
			const st = text('status');
			return { text: st === 'done' ? 'Marked a team task done' : st === 'dropped' ? 'Dropped a team task' : 'Moved a team task', of };
		}
		return { text: b === 'claim' ? 'Took a team task' : b === 'edit' ? 'Edited a team task' : 'Changed a team task', of };
	}
	if (head === 'meetings') {
		if (!a) return { text: 'Created a meeting', name: text('title') };
		const of: Ref = { type: 'meeting', id: a };
		if (!b) return { text: 'Edited a meeting', of, detail: text('reason') };
		if (b === 'delete') return { text: 'Cancelled a meeting', of, detail: text('reason') };
		if (b === 'actions') return { text: 'Added an action item', of, detail: text('title') };
		if (b === 'files') return { text: d === 'remove' ? 'Removed a file from a meeting' : 'Added a file to a meeting', of };
		if (b === 'form') return { text: c === 'delete' ? 'Removed a meeting form' : 'Edited a meeting form', of };
		if (b === 'library-links') return { text: d === 'remove' ? 'Removed a link from a meeting' : 'Added a link to a meeting', of };
		return { text: MEETING_WORDS[b] ?? 'Changed a meeting', of };
	}
	if (head === 'teams' && a) {
		const of: Ref = { type: 'team', id: a };
		if (!b) return { text: 'Edited a team', of };
		if (b === 'board') return { text: 'Created a team task', name: text('title'), about: of };
		if (b === 'context' || b === 'handbook' || b === 'profile') return { text: 'Edited a team page', of };
		if (b === 'files') return { text: d === 'remove' ? 'Removed a file from a team' : 'Added a file to a team', of };
		if (b === 'members') return !c ? { text: 'Added a member', of, about: person(text('member')), detail: text('name') } : { text: d === 'remove' ? 'Removed a member' : 'Changed a member’s role', of, about: person(c) };
		if (b === 'merge') return { text: 'Merged a team', of };
		if (b === 'subteams') return !c ? { text: 'Added a subteam', of, detail: text('name') } : d === 'members' ? { text: 'Added a subteam member', of, about: person(text('member')) } : { text: 'Edited a subteam', of, detail: text('name') };
		return { text: 'Changed a team', of };
	}
	if (head === 'people') return !a ? { text: 'Edited website text' } : a === 'add' ? { text: 'Added people' } : a === 'import' ? { text: 'Imported people' } : { text: 'Edited a person', of: person(a) };
	if (head === 'email') {
		if (a === 'new') return { text: action === 'schedule' ? 'Scheduled an email' : 'Sent an email', name: text('subject') };
		const admin: Record<string, string> = { bulk: 'Changed several emails', digest: 'Sent the exec digest', invite: 'Sent hub invites', run: 'Sent the daily reminders', test: 'Sent a test email' };
		if (a && admin[a]) return { text: admin[a] };
		return { text: EMAIL_ACTIONS[action] ?? 'Changed an email', of: isId(a) ? { type: 'email', id: a } : undefined };
	}
	if (head === 'files') return { text: 'Uploaded a file' };
	if (head === 'photos') {
		const op = text('op');
		return { text: op === 'share-link' ? 'Made a photo share link' : op === 'group-photos' ? 'Grouped photos' : op === 'rename-group' ? 'Renamed a photo group' : 'Changed photos', detail: text('new_group') || text('photo_group') };
	}
	if (head === 'forms') return { text: action === 'submit' ? 'Submitted the Club Needs Form' : 'Edited the Club Needs Form' };
	if (head === 'settings') return { text: 'Edited their profile' };
	if (head === 'availability') return { text: 'Set their weekly hours' };
	if (head === 'connect') return { text: 'Created an MCP & CLI token' };
	if (head === 'passkeys') return { text: b === 'revoke' ? 'Removed a passkey' : 'Added a passkey' };
	if (head === 'hive-iphone') return { text: 'Registered an iPhone' };
	if (head === 'site') return a === 'posts' ? { text: action === 'add' ? 'Added a social post' : action === 'delete' ? 'Deleted a social post' : 'Edited a social post' } : { text: 'Restored website text' };
	return { text: 'Made a change', detail: m[2] };
}
