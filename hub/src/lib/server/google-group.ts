// Syncs website newsletter signups into the club's Google Group via Cloud Identity API.
import { all, getMeta, nowIso, run, setMeta } from './db.ts';
import type { Env } from '../types.ts';

export const GROUP_EMAIL = 'agenticaiuw@g-groups.wisc.edu';
export const REDIRECT_URI = 'https://hub.agenticaiuw.com/google/callback';
const SCOPES = 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/cloud-identity.groups';
const API = 'https://cloudidentity.googleapis.com/v1';
const SOURCE = '%Website signup%';
const KEY = { token: 'google_group_token', account: 'google_group_account', group: 'google_group_name', error: 'google_group_error' };
const enc = new TextEncoder();

export const configured = (env: Env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function cryptoKey(env: Env) {
	const raw = await crypto.subtle.digest('SHA-256', enc.encode(`google-group:${env.GOOGLE_CLIENT_SECRET}`));
	return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function seal(env: Env, text: string) {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(env), enc.encode(text)));
	return `${b64(iv)}.${b64(box)}`;
}

async function open(env: Env, sealed: string) {
	const [iv, box] = sealed.split('.');
	return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await cryptoKey(env), unb64(box)));
}

export function authUrl(env: Env, state: string) {
	const q = new URLSearchParams({
		client_id: env.GOOGLE_CLIENT_ID!,
		redirect_uri: REDIRECT_URI,
		response_type: 'code',
		scope: SCOPES,
		access_type: 'offline',
		prompt: 'consent',
		include_granted_scopes: 'true',
		state
	});
	return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function token(env: Env, body: Record<string, string>) {
	const res = await fetch('https://oauth2.googleapis.com/token', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, ...body })
	});
	const data = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; id_token?: string; error?: string; error_description?: string };
	if (!res.ok || !data.access_token) throw new Error(data.error_description || data.error || `Google answered ${res.status}`);
	return data;
}

const tokenEmail = (idToken = '') => {
	try {
		return String((JSON.parse(atob(idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { email?: string }).email ?? '');
	} catch {
		return '';
	}
};

async function api(access: string, path: string, init: RequestInit = {}) {
	const res = await fetch(`${API}/${path}`, { ...init, headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json', ...init.headers } });
	const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & Record<string, unknown>;
	return { status: res.status, data, message: data.error?.message || `Google answered ${res.status}` };
}

export async function connect(env: Env, code: string) {
	const t = await token(env, { code, redirect_uri: REDIRECT_URI, grant_type: 'authorization_code' });
	if (!t.refresh_token) throw new Error('Google didn’t give the hub a lasting sign-in. Try Connect again.');
	const account = tokenEmail(t.id_token);
	const r = await api(t.access_token!, `groups:lookup?groupKey.id=${encodeURIComponent(GROUP_EMAIL)}`);
	if (r.status !== 200 || typeof r.data.name !== 'string') throw new Error(`This account can’t manage ${GROUP_EMAIL}: ${r.message}`);
	await Promise.all([
		setMeta(env.DB, KEY.token, await seal(env, t.refresh_token)),
		setMeta(env.DB, KEY.account, account),
		setMeta(env.DB, KEY.group, r.data.name),
		setMeta(env.DB, KEY.error, '')
	]);
	return account;
}

async function accessAndGroup(env: Env) {
	const [sealed, group] = await Promise.all([getMeta(env.DB, KEY.token), getMeta(env.DB, KEY.group)]);
	if (!sealed || !group || !configured(env)) return null;
	try {
		const access = (await token(env, { refresh_token: await open(env, sealed), grant_type: 'refresh_token' })).access_token!;
		return { access, group };
	} catch (e) {
		await setMeta(env.DB, KEY.error, `The Google sign-in stopped working (${e instanceof Error ? e.message : String(e)}). Connect again.`);
		return null;
	}
}

export async function syncGroup(env: Env) {
	const pending = await all<{ id: number; email: string }>(
		env.DB,
		`SELECT id, email FROM newsletter WHERE sources LIKE ? AND group_added_at = '' AND group_error = '' ORDER BY id LIMIT 25`,
		SOURCE
	);
	if (!pending.length) return;
	const conn = await accessAndGroup(env);
	if (!conn) return;
	for (const p of pending) {
		const r = await api(conn.access, `${conn.group}/memberships`, {
			method: 'POST',
			body: JSON.stringify({ preferredMemberKey: { id: p.email }, roles: [{ name: 'MEMBER' }] })
		});
		if (r.status === 200 || r.status === 409) await run(env.DB, 'UPDATE newsletter SET group_added_at = ? WHERE id = ?', nowIso(), p.id);
		else if (r.status === 401 || r.status === 429 || r.status >= 500) break;
		else await run(env.DB, 'UPDATE newsletter SET group_error = ? WHERE id = ?', r.message.slice(0, 300), p.id);
	}
}

export const syncGroupQuietly = (env: Env) => syncGroup(env).catch((e) => console.error('[google group]', e));

export async function countGroupMembers(env: Env): Promise<number | null> {
	const conn = await accessAndGroup(env);
	if (!conn) return null;
	let total = 0;
	let pageToken = '';
	for (let page = 0; page < 25; page++) {
		const q = new URLSearchParams({ pageSize: '1000', view: 'BASIC', ...(pageToken ? { pageToken } : {}) });
		const r = await api(conn.access, `${conn.group}/memberships?${q}`);
		if (r.status !== 200) return console.error('[google group] member count failed:', r.message), null;
		if (Array.isArray(r.data.memberships)) total += r.data.memberships.length;
		pageToken = typeof r.data.nextPageToken === 'string' ? r.data.nextPageToken : '';
		if (!pageToken) return total;
	}
	return total;
}

export async function groupStatus(env: Env) {
	const [sealed, account, error, membersRaw, counts, failed] = await Promise.all([
		getMeta(env.DB, KEY.token),
		getMeta(env.DB, KEY.account),
		getMeta(env.DB, KEY.error),
		getMeta(env.DB, 'live_stat_mailing'),
		all<{ added: number; waiting: number }>(
			env.DB,
			`SELECT SUM(group_added_at <> '') AS added, SUM(group_added_at = '' AND group_error = '') AS waiting FROM newsletter WHERE sources LIKE ?`,
			SOURCE
		),
		all<{ id: number; email: string; group_error: string }>(
			env.DB,
			`SELECT id, email, group_error FROM newsletter WHERE sources LIKE ? AND group_error <> '' ORDER BY id DESC LIMIT 50`,
			SOURCE
		)
	]);
	return {
		group: GROUP_EMAIL,
		configured: configured(env),
		connected: !!sealed,
		account: account ?? '',
		error: error ?? '',
		members: membersRaw && /^\d+$/.test(membersRaw) ? Number(membersRaw) : null,
		added: counts[0]?.added ?? 0,
		waiting: counts[0]?.waiting ?? 0,
		failed
	};
}
