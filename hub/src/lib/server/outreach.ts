// Outreach: people and organizations outside the club (companies, faculty, campus offices,
// investors, other clubs). Execs and the Business team see them, on the Business team's page. Kept apart from the newsletter list: nothing here is ever
// added to the newsletter or the Google Group.
import { all, BUSINESS_TEAM, first, nowIso, run } from './db.ts';
import { id as parseId, isEmail, list, str, type FormData } from './form.ts';

export type Outreach = {
	id: number;
	name: string;
	organization: string;
	scope: string;
	kind: string;
	region: string;
	email: string;
	phone: string;
	link: string;
	purpose: string;
	owner: string;
	status: string;
	priority: string;
	amount: string;
	outcome: string;
	notes: string;
	source: string;
	created_at: string;
	updated_at: string;
};

export const OUTREACH_SCOPES = ['UW', 'External'] as const;
export const OUTREACH_TYPES_BY_SCOPE: Record<string, readonly string[]> = {
	UW: ['Grant', 'Office / Dept', 'Club', 'Person'],
	External: ['Company', 'Grant', 'Club', 'Person']
};

/** The columns a form can set, with their longest allowed length. */
const FIELDS = {
	organization: 200,
	name: 200,
	scope: 40,
	kind: 80,
	region: 80,
	email: 200,
	phone: 60,
	link: 500,
	purpose: 500,
	owner: 100,
	status: 80,
	priority: 40,
	amount: 120,
	outcome: 1000,
	notes: 5000,
	source: 500
} as const;

type Field = keyof typeof FIELDS;
export type OutreachInput = Record<Field, string>;

/** The form's values, or the error key for the notice. */
export function readOutreach(form: FormData): {
	values: OutreachInput;
	error?: 'missing' | 'email';
} {
	const values = Object.fromEntries(Object.entries(FIELDS).map(([k, max]) => [k, str(form[k], max)])) as OutreachInput;
	values.email = values.email.toLowerCase();
	if (!values.organization && !values.name) return { values, error: 'missing' };
	if (values.email) {
		const addrs = values.email
			.split(/[,\n;]+/)
			.map((a) => a.trim())
			.filter(Boolean);
		if (!addrs.length || addrs.some((a) => !isEmail(a))) return { values, error: 'email' };
		values.email = addrs.join(', ');
	}
	return { values };
}

export type OutreachFilter = { q: string; status: string; scope?: string; kind: string };

export function listOutreach(db: D1Database, f: OutreachFilter) {
	const where: string[] = [];
	const args: string[] = [];
	for (const c of ['status', 'scope', 'kind'] as const) {
		const val = f[c];
		if (!val) continue;
		where.push(`${c} = ?`);
		args.push(val);
	}
	if (f.q) {
		where.push(
			"((name || ' ' || organization || ' ' || email || ' ' || purpose || ' ' || owner || ' ' || amount || ' ' || outcome || ' ' || notes) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM outreach_people p WHERE p.outreach_id = outreach.id AND (p.name || ' ' || p.role || ' ' || p.email || ' ' || p.notes) LIKE ? ESCAPE '\\'))"
		);
		const pat = `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		args.push(pat, pat);
	}
	return all<Outreach>(
		db,
		`SELECT * FROM outreach${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
		 ORDER BY CASE priority WHEN 'Focus' THEN 0 WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 WHEN 'Low' THEN 3 WHEN 'Archive' THEN 5 ELSE 4 END, (organization = ''), organization COLLATE NOCASE, name COLLATE NOCASE`,
		...args
	);
}

/** Values already in use, offered as suggestions in the form. */
export async function outreachOptions(db: D1Database) {
	const col = (c: string) => db.prepare(`SELECT DISTINCT ${c} AS v FROM outreach WHERE ${c} != ''`);
	const res = await db.batch<{ v: string }>([
		col('kind'),
		col('status'),
		col('priority'),
		col('region'),
		col('owner'),
		db.prepare('SELECT name AS v FROM members WHERE active = 1'),
		col('scope')
	]);
	const pick = (...i: number[]) => [...new Set(i.flatMap((n) => res[n].results.map((r) => r.v)))].sort((a, b) => a.localeCompare(b));
	return {
		scopes: [...new Set([...OUTREACH_SCOPES, ...res[6].results.map((r) => r.v)])],
		kinds: [...new Set([...OUTREACH_TYPES_BY_SCOPE.UW, ...OUTREACH_TYPES_BY_SCOPE.External, ...pick(0)])],
		statuses: pick(1),
		priorities: pick(2),
		regions: pick(3),
		owners: pick(4, 5)
	};
}

export type OutreachOptions = Awaited<ReturnType<typeof outreachOptions>>;

export const outreachById = (db: D1Database, id: number) => first<Outreach>(db, 'SELECT * FROM outreach WHERE id = ?', id);

const COLUMNS = Object.keys(FIELDS) as Field[];

export async function addOutreach(db: D1Database, v: OutreachInput) {
	const row = await first<{ id: number }>(db, `INSERT INTO outreach (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')}) RETURNING id`, ...COLUMNS.map((c) => v[c] ?? ''));
	return row!.id;
}

export function saveOutreach(db: D1Database, id: number, v: OutreachInput) {
	return run(db, `UPDATE outreach SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...COLUMNS.map((c) => v[c] ?? ''), nowIso(), id);
}

export const deleteOutreach = (db: D1Database, id: number) => run(db, 'DELETE FROM outreach WHERE id = ?', id);

/** Columns that can be changed across many contacts at once, with their max lengths. */
export const BULK_FIELDS = {
	status: 80,
	priority: 40,
	scope: 40,
	kind: 80,
	owner: 100,
	region: 80
} as const;

export type BulkField = keyof typeof BULK_FIELDS;

export const isBulkField = (value: string): value is BulkField => Object.hasOwn(BULK_FIELDS, value);

/** Positive, deduplicated contact ids from a form submission. */
export function parseOutreachIds(raw: FormData[string] | undefined): number[] {
	const out: number[] = [];
	const seen = new Set<number>();
	for (const item of list(raw)) {
		const n = parseId(item);
		if (n !== null && !seen.has(n)) {
			seen.add(n);
			out.push(n);
		}
	}
	return out;
}

// D1 caps bound parameters per statement at 100; chunking keeps large selections safe.
const CHUNK = 80;
const chunks = <T>(items: T[]) => {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
	return out;
};

/** Sets one column on every selected contact. Returns how many rows changed. */
export async function bulkUpdateOutreach(db: D1Database, ids: number[], field: BulkField, value: string): Promise<number> {
	if (!ids.length) return 0;
	const clean = value.trim().slice(0, BULK_FIELDS[field]);
	const now = nowIso();
	const res = await db.batch(
		chunks(ids).map((part) =>
			db.prepare(`UPDATE outreach SET ${field} = ?, updated_at = ? WHERE id IN (${part.map(() => '?').join(', ')})`).bind(clean, now, ...part)
		)
	);
	return res.reduce((n, r) => n + (r.meta?.changes ?? 0), 0);
}

/** Removes every selected contact. Returns how many rows were deleted. */
export async function bulkDeleteOutreach(db: D1Database, ids: number[]): Promise<number> {
	if (!ids.length) return 0;
	const res = await db.batch(
		chunks(ids).map((part) => db.prepare(`DELETE FROM outreach WHERE id IN (${part.map(() => '?').join(', ')})`).bind(...part))
	);
	return res.reduce((n, r) => n + (r.meta?.changes ?? 0), 0);
}

/** Shown as a link only when it is one; the column sometimes holds a name or a note instead. */
export const linkHref = (link: string) => (/^https?:\/\/\S+$/i.test(link) ? link : '');

/** The Business team's id: its page holds the contacts. */
export const businessTeamId = async (db: D1Database) =>
	(await db.prepare('SELECT id FROM teams WHERE is_business = 1 ORDER BY id LIMIT 1').first<number>('id').catch(() => null)) ??
	(await db.prepare('SELECT id FROM teams WHERE name = ?').bind(BUSINESS_TEAM).first<number>('id'));

export type OutreachRequest = {
	id: number;
	outreach_id: number;
	title: string;
	amount: string;
	status: string;
	notes: string;
	created_at?: string;
};

export type OutreachPerson = {
	id: number;
	outreach_id: number;
	name: string;
	role: string;
	email: string;
	notes: string;
	created_at?: string;
};

/** The contacts list on the Business team's page, filtered by `contact_*` in the address. */
export async function contactsSection(db: D1Database, url: URL) {
	const filter = {
		q: str(url.searchParams.get('contact_q'), 100),
		status: str(url.searchParams.get('contact_status'), 80),
		scope: str(url.searchParams.get('contact_scope'), 40),
		kind: str(url.searchParams.get('contact_kind'), 80)
	};
	const [rows, options, total, allRequests, allPeople, activityRows] = await Promise.all([
		listOutreach(db, filter),
		outreachOptions(db),
		db.prepare('SELECT COUNT(*) AS n FROM outreach').first<number>('n'),
		all<OutreachRequest>(db, 'SELECT id, outreach_id, title, amount, status, notes FROM outreach_requests ORDER BY id ASC').catch(() => []),
		all<OutreachPerson>(db, 'SELECT id, outreach_id, name, role, email, notes FROM outreach_people ORDER BY id ASC').catch(() => []),
		all<{ outreach_id: number }>(
			db,
			'SELECT DISTINCT outreach_id FROM outreach_links UNION SELECT DISTINCT outreach_id FROM outreach_meetings'
		).catch(() => [])
	]);
	const reqByOutreach = new Map<number, OutreachRequest[]>();
	for (const req of allRequests) {
		const list = reqByOutreach.get(req.outreach_id) ?? [];
		list.push(req);
		reqByOutreach.set(req.outreach_id, list);
	}
	const peopleByOutreach = new Map<number, OutreachPerson[]>();
	for (const p of allPeople) {
		const list = peopleByOutreach.get(p.outreach_id) ?? [];
		list.push(p);
		peopleByOutreach.set(p.outreach_id, list);
	}
	const activeSet = new Set(activityRows.map((a) => a.outreach_id));
	return {
		filter,
		options,
		total: total ?? 0,
		rows: rows.map((r) => ({
			id: r.id,
			name: r.name,
			organization: r.organization,
			scope: r.scope,
			kind: r.kind,
			email: r.email,
			owner: r.owner,
			status: r.status,
			priority: r.priority,
			amount: r.amount,
			outcome: r.outcome,
			notes: r.notes,
			requests: reqByOutreach.get(r.id) ?? [],
			people: peopleByOutreach.get(r.id) ?? [],
			hasActivity: activeSet.has(r.id)
		}))
	};
}

export type ContactsSection = Awaited<ReturnType<typeof contactsSection>>;
