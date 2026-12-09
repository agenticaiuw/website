import { redirect } from '@sveltejs/kit';
import { canRunBusiness, isExec, isOwner } from '../perm.ts';
import type { Viewer } from '../types.ts';

export * from '../perm.ts';

export async function canManageRoles(db: D1Database, v: Viewer) {
	if (isOwner(v)) return true;
	if (!isExec(v)) return false;
	return !(await db.prepare('SELECT 1 FROM members WHERE is_owner = 1 LIMIT 1').first());
}

export function execOnly(v: Viewer) { if (!isExec(v)) redirect(303, '/?error=forbidden'); }
export function businessOnly(v: Viewer) { if (!canRunBusiness(v)) redirect(303, '/?error=forbidden'); }

export type FormData = Record<string, string | File | (string | File)[]>;

export async function readForm(request: Request): Promise<FormData> {
	const out: FormData = {};
	const body = await request.formData().catch(() => null);
	if (!body) return out;
	for (const [key, value] of body.entries()) {
		const prev = out[key];
		out[key] = prev === undefined ? value : Array.isArray(prev) ? [...prev, value] : [prev, value];
	}
	return out;
}

export function str(v: unknown, max = 5000): string {
	const s = Array.isArray(v) ? v[0] : v;
	return typeof s === 'string' ? s.trim().slice(0, max) : '';
}

export function list(v: unknown): string[] {
	const arr = Array.isArray(v) ? v : v === undefined ? [] : [v];
	return arr.map((x) => (typeof x === 'string' ? x.trim() : ''));
}

export function id(v: unknown): number | null {
	const n = Number(str(v));
	return Number.isInteger(n) && n > 0 ? n : null;
}

export function withNotice(path: string, key: 'ok' | 'error', value: string) {
	const u = new URL(path, 'http://hub.local');
	u.searchParams.delete('ok');
	u.searchParams.delete('error');
	u.searchParams.set(key, value);
	return u.pathname + u.search;
}

export const isEmail = (s: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(s);
export function isHttpUrl(s: string) {
	try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; }
}
