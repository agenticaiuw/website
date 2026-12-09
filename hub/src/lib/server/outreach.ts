import { all, BUSINESS_TEAM, first, nowIso, run } from './db.ts';
import { id as parseId, isEmail, list, str, type FormData } from './form.ts';
import { OUTREACH_SCOPES, OUTREACH_TYPES_BY_SCOPE } from '../ui.ts';

export { OUTREACH_SCOPES, OUTREACH_TYPES_BY_SCOPE };

export type Outreach = {
	id: number; name: string; organization: string; scope: string; kind: string; region: string;
	email: string; phone: string; link: string; purpose: string; owner: string; status: string;
	priority: string; amount: string; outcome: string; notes: string; source: string;
	created_at: string; updated_at: string;
};
export type OutreachRequest = { id: number; outreach_id: number; title: string; amount: string; status: string; notes: string; created_at?: string };
export type OutreachPerson = { id: number; outreach_id: number; name: string; role: string; email: string; notes: string; created_at?: string };

const FIELDS = {
	organization: 200, name: 200, scope: 40, kind: 80, region: 80, email: 200, phone: 60, link: 500,
	purpose: 500, owner: 100, status: 80, priority: 40, amount: 120, outcome: 1000, notes: 5000, source: 500
} as const;
type Field = keyof typeof FIELDS;
export type OutreachInput = Record<Field, string>;

export function readOutreach(form: FormData): { values: OutreachInput; error?: 'missing' | 'email' } {
	const values = Object.fromEntries(Object.entries(FIELDS).map(([k, max]) => [k, str(form[k], max)])) as OutreachInput;
	values.email = values.email.toLowerCase();
	if (!values.organization && !values.name) return { values, error: 'missing' };
	if (values.email) {
		const addrs = values.email.split(/[,\n;]+/).map((a) => a.trim()).filter(Boolean);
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
		if (!f[c]) continue;
		where.push(`${c} = ?`);
		args.push(f[c]!);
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

export async function outreachOptions(db: D1Database) {
	const col = (c: string) => db.prepare(`SELECT DISTINCT ${c} AS v FROM outreach WHERE ${c} != ''`);
	const res = await db.batch<{ v: string }>([
		col('kind'), col('status'), col('priority'), col('region'), col('owner'),
		db.prepare('SELECT name AS v FROM members WHERE active = 1'), col('scope')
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

export const saveOutreach = (db: D1Database, id: number, v: OutreachInput) =>
	run(db, `UPDATE outreach SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...COLUMNS.map((c) => v[c] ?? ''), nowIso(), id);

export const deleteOutreach = (db: D1Database, id: number) => run(db, 'DELETE FROM outreach WHERE id = ?', id);

export const BULK_FIELDS = { status: 80, priority: 40, scope: 40, kind: 80, owner: 100, region: 80 } as const;
export type BulkField = keyof typeof BULK_FIELDS;
export const isBulkField = (value: string): value is BulkField => Object.hasOwn(BULK_FIELDS, value);

export function parseOutreachIds(raw: FormData[string] | undefined): number[] {
	const seen = new Set<number>();
	for (const item of list(raw)) {
		const n = parseId(item);
		if (n !== null) seen.add(n);
	}
	return [...seen];
}

const chunks = <T>(items: T[], size = 80) =>
	Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

export async function bulkUpdateOutreach(db: D1Database, ids: number[], field: BulkField, value: string): Promise<number> {
	if (!ids.length) return 0;
	const clean = value.trim().slice(0, BULK_FIELDS[field]);
	const now = nowIso();
	const res = await db.batch(
		chunks(ids).map((part) => db.prepare(`UPDATE outreach SET ${field} = ?, updated_at = ? WHERE id IN (${part.map(() => '?').join(', ')})`).bind(clean, now, ...part))
	);
	return res.reduce((n, r) => n + (r.meta?.changes ?? 0), 0);
}

export async function bulkDeleteOutreach(db: D1Database, ids: number[]): Promise<number> {
	if (!ids.length) return 0;
	const res = await db.batch(chunks(ids).map((part) => db.prepare(`DELETE FROM outreach WHERE id IN (${part.map(() => '?').join(', ')})`).bind(...part)));
	return res.reduce((n, r) => n + (r.meta?.changes ?? 0), 0);
}

export const linkHref = (link: string) => (/^https?:\/\/\S+$/i.test(link) ? link : '');

export const businessTeamId = async (db: D1Database) =>
	(await db.prepare('SELECT id FROM teams WHERE is_business = 1 ORDER BY id LIMIT 1').first<number>('id').catch(() => null)) ??
	(await db.prepare('SELECT id FROM teams WHERE name = ?').bind(BUSINESS_TEAM).first<number>('id'));

const groupByOutreach = <T extends { outreach_id: number }>(rows: T[]) => {
	const map = new Map<number, T[]>();
	for (const row of rows) (map.get(row.outreach_id) ?? map.set(row.outreach_id, []).get(row.outreach_id)!).push(row);
	return map;
};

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
		all<{ outreach_id: number }>(db, 'SELECT DISTINCT outreach_id FROM outreach_links UNION SELECT DISTINCT outreach_id FROM outreach_meetings').catch(() => [])
	]);
	const reqBy = groupByOutreach(allRequests);
	const peopleBy = groupByOutreach(allPeople);
	const activeSet = new Set(activityRows.map((a) => a.outreach_id));
	return {
		filter,
		options,
		total: total ?? 0,
		rows: rows.map((r) => ({
			id: r.id, name: r.name, organization: r.organization, scope: r.scope, kind: r.kind,
			email: r.email, owner: r.owner, status: r.status, priority: r.priority, amount: r.amount,
			outcome: r.outcome, notes: r.notes,
			requests: reqBy.get(r.id) ?? [], people: peopleBy.get(r.id) ?? [], hasActivity: activeSet.has(r.id)
		}))
	};
}

export type ContactsSection = Awaited<ReturnType<typeof contactsSection>>;
