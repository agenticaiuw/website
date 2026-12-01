import { all, first, nowIso, run } from './db.ts';
import type { Env, Member } from '../types.ts';

export const PHONE_JSON_URL = 'https://agenticaiuw.github.io/hive/phone.json';
export const PHONE_WORKFLOW_URL = 'https://api.github.com/repos/agenticaiuw/hive/actions/workflows/phone.yml/dispatches';
export const DEFAULT_INSTALL_URL = 'itms-services://?action=download-manifest&url=https://agenticaiuw.github.io/hive/manifest.plist';
/** Apple's annual cap on registered Development iPhones per developer account. */
export const APPLE_DEVICE_LIMIT = 100;
const MAX_DEVICES_PER_MEMBER = 5;
const ENROLL_MINUTES = 15;

const enc = new TextEncoder();

export type HiveIphoneRow = {
	id: number;
	member_id: number;
	udid_hash: string;
	device_name: string;
	product: string;
	ios_version: string;
	status: 'building' | 'ready' | 'failed';
	error: string;
	created_at: string;
	updated_at: string;
};

export type PublishedPhone = {
	version: string;
	build: number;
	install: string;
	devices: Set<string>;
};

export type ProfilePayload = {
	udid: string;
	challenge: string;
	product: string;
	version: string;
	deviceName: string;
};

function b64url(bytes: ArrayBuffer | Uint8Array) {
	const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	let s = '';
	for (const b of arr) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmac(secret: string, data: string) {
	const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

/** Matches Hive's phone/src/bootstrap.rs::valid (hex digits and dashes, 8..=80 chars). */
export function validUdid(udid: string) {
	const s = udid.trim();
	return s.length >= 8 && s.length <= 80 && /^[0-9a-fA-F-]+$/.test(s);
}

/** Matches Hive's phone/src/lib.rs::listing: lowercase SHA-256 hex of uppercase UDID without dashes. */
export async function udidListing(udid: string) {
	const normalized = udid.trim().replace(/-/g, '').toUpperCase();
	const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(normalized)));
	return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Short-lived signed token embedded in the .mobileconfig so iOS profiled can authenticate without cookies. */
export async function signEnrollToken(secret: string, memberId: number, now = Date.now()) {
	const exp = Math.floor(now / 1000) + ENROLL_MINUTES * 60;
	const payload = `${memberId}.${exp}`;
	return `${payload}.${await hmac(secret, `hive-iphone:${payload}`)}`;
}

export async function verifyEnrollToken(secret: string, token: string, now = Date.now()): Promise<number | null> {
	const parts = token.trim().split('.');
	if (parts.length !== 3) return null;
	const [memberId, exp, sig] = parts;
	if (!/^\d+$/.test(memberId) || !/^\d+$/.test(exp)) return null;
	if (Number(exp) < now / 1000) return null;
	const expected = await hmac(secret, `hive-iphone:${memberId}.${exp}`);
	if (expected.length !== sig.length) return null;
	let diff = 0;
	for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
	return diff === 0 ? Number(memberId) : null;
}

function xmlEscape(s: string) {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function xmlUnescape(s: string) {
	return s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
}

/** Apple OTA Profile Service .mobileconfig that asks iOS for the iPhone's UDID once and installs nothing. */
export function buildMobileConfig(enrollUrl: string, challenge: string, uuid = crypto.randomUUID().toUpperCase()) {
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>PayloadContent</key>
	<dict>
		<key>URL</key>
		<string>${xmlEscape(enrollUrl)}</string>
		<key>DeviceAttributes</key>
		<array>
			<string>UDID</string>
			<string>PRODUCT</string>
			<string>VERSION</string>
			<string>DEVICE_NAME</string>
		</array>
		<key>Challenge</key>
		<string>${xmlEscape(challenge)}</string>
	</dict>
	<key>PayloadOrganization</key>
	<string>Agentic AI UW</string>
	<key>PayloadDisplayName</key>
	<string>Register iPhone for Hive</string>
	<key>PayloadVersion</key>
	<integer>1</integer>
	<key>PayloadUUID</key>
	<string>${xmlEscape(uuid)}</string>
	<key>PayloadIdentifier</key>
	<string>com.agenticaiuw.hive.enroll</string>
	<key>PayloadDescription</key>
	<string>Reads your iPhone UDID once so Agentic AI UW can register it for Hive. Nothing stays installed on your iPhone.</string>
	<key>PayloadType</key>
	<string>Profile Service</string>
</dict>
</plist>
`;
}

/**
 * Extracts the device attribute plist from iOS profiled's PKCS#7-signed POST body (or raw XML plist).
 * The signed CMS envelope carries the XML plist payload in cleartext between `<plist` and `</plist>`.
 */
export function parseProfileResponse(body: ArrayBuffer | Uint8Array | string): ProfilePayload | null {
	const raw = typeof body === 'string' ? body : new TextDecoder('latin1').decode(body instanceof Uint8Array ? body : new Uint8Array(body));
	const start = raw.indexOf('<plist');
	const end = raw.indexOf('</plist>');
	if (start < 0 || end < 0 || end <= start) return null;
	const xml = raw.slice(start, end + '</plist>'.length);
	const pairs = new Map<string, string>();
	for (const match of xml.matchAll(/<key>\s*([^<]+?)\s*<\/key>\s*<string>([\s\S]*?)<\/string>/g)) {
		pairs.set(match[1].trim().toUpperCase(), xmlUnescape(match[2].trim()));
	}
	const udid = pairs.get('UDID') ?? '';
	if (!udid) return null;
	return {
		udid,
		challenge: pairs.get('CHALLENGE') ?? '',
		product: pairs.get('PRODUCT') ?? '',
		version: pairs.get('VERSION') ?? '',
		deviceName: pairs.get('DEVICE_NAME') ?? ''
	};
}

export async function fetchPublishedPhone(fetcher: typeof fetch = fetch): Promise<PublishedPhone | null> {
	try {
		const res = await fetcher(PHONE_JSON_URL, { headers: { accept: 'application/json' }, cache: 'no-store' });
		if (!res.ok) return null;
		const data = (await res.json()) as { version?: unknown; build?: unknown; install?: unknown; devices?: unknown };
		const devices = new Set<string>(Array.isArray(data.devices) ? data.devices.filter((d): d is string => typeof d === 'string').map((d) => d.toLowerCase()) : []);
		return {
			version: typeof data.version === 'string' ? data.version : '',
			build: typeof data.build === 'number' ? data.build : 0,
			install: typeof data.install === 'string' && data.install.startsWith('itms-services://') ? data.install : DEFAULT_INSTALL_URL,
			devices
		};
	} catch {
		return null;
	}
}

/** Apple's App Store Connect device name field accepts printable ASCII, up to ~50 chars. */
export function safeAppleDeviceName(memberName: string, deviceName = '', product = '') {
	const base = (deviceName || `${memberName} iPhone` || product || 'Club iPhone')
		.replace(/[^\x20-\x7e]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return (base || 'Club iPhone').slice(0, 50);
}

export async function dispatchPhoneWorkflow(token: string, udid: string, name: string, fetcher: typeof fetch = fetch) {
	const res = await fetcher(PHONE_WORKFLOW_URL, {
		method: 'POST',
		headers: {
			authorization: `Bearer ${token}`,
			accept: 'application/vnd.github+json',
			'user-agent': 'agenticaiuw-hub',
			'x-github-api-version': '2022-11-28',
			'content-type': 'application/json'
		},
		body: JSON.stringify({ ref: 'main', inputs: { udid: udid.trim(), name } })
	});
	if (!res.ok) {
		const text = (await res.text().catch(() => '')).slice(0, 200);
		throw new Error(`GitHub returned ${res.status}${text ? `: ${text}` : ''}`);
	}
}

export async function syncMemberIphones(db: D1Database, memberId: number, published: PublishedPhone | null): Promise<HiveIphoneRow[]> {
	const rows = await all<HiveIphoneRow>(db, 'SELECT * FROM hive_iphones WHERE member_id = ? ORDER BY updated_at DESC, id DESC', memberId);
	if (!published) return rows;
	const now = nowIso();
	for (const row of rows) {
		if (published.devices.has(row.udid_hash.toLowerCase()) && row.status !== 'ready') {
			await run(db, "UPDATE hive_iphones SET status = 'ready', error = '', updated_at = ? WHERE id = ?", now, row.id);
			row.status = 'ready';
			row.error = '';
			row.updated_at = now;
		}
	}
	return rows;
}

export type RegisterResult =
	| { ok: true; status: 'ready' | 'building' }
	| { ok: false; code: 'udid' | 'limit' | 'cap' | 'token' | 'dispatch'; message: string };

/**
 * Registers a club member's iPhone UDID: records its SHA-256 hash in D1 and triggers Hive's phone.yml
 * workflow so App Store Connect adds the device and GitHub Pages publishes a freshly signed Hive.ipa.
 */
export async function registerIphone(
	env: Env,
	member: Pick<Member, 'id' | 'name' | 'role'>,
	info: { udid: string; deviceName?: string; product?: string; version?: string },
	fetcher: typeof fetch = fetch
): Promise<RegisterResult> {
	const udid = info.udid.trim();
	if (!validUdid(udid)) return { ok: false, code: 'udid', message: 'That does not look like a valid iPhone UDID.' };

	const udidHash = await udidListing(udid);
	const deviceName = safeAppleDeviceName(member.name, info.deviceName, info.product);
	const product = (info.product ?? '').trim().slice(0, 40);
	const iosVersion = (info.version ?? '').trim().slice(0, 30);
	const now = nowIso();

	const existing = await first<HiveIphoneRow>(env.DB, 'SELECT * FROM hive_iphones WHERE udid_hash = ?', udidHash);
	const published = await fetchPublishedPhone(fetcher);
	const alreadySigned = published?.devices.has(udidHash) ?? false;

	if (!existing && member.role !== 'exec') {
		const mine = await first<{ n: number }>(env.DB, 'SELECT COUNT(*) AS n FROM hive_iphones WHERE member_id = ?', member.id);
		if ((mine?.n ?? 0) >= MAX_DEVICES_PER_MEMBER) {
			return { ok: false, code: 'limit', message: `You already have ${MAX_DEVICES_PER_MEMBER} registered iPhones. Ask an exec if you need another.` };
		}
	}

	if (alreadySigned) {
		await run(
			env.DB,
			`INSERT INTO hive_iphones (member_id, udid_hash, device_name, product, ios_version, status, error, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, 'ready', '', ?, ?)
			 ON CONFLICT(udid_hash) DO UPDATE SET
			   member_id = excluded.member_id,
			   device_name = CASE WHEN excluded.device_name != '' THEN excluded.device_name ELSE hive_iphones.device_name END,
			   product = CASE WHEN excluded.product != '' THEN excluded.product ELSE hive_iphones.product END,
			   ios_version = CASE WHEN excluded.ios_version != '' THEN excluded.ios_version ELSE hive_iphones.ios_version END,
			   status = 'ready', error = '', updated_at = excluded.updated_at`,
			member.id,
			udidHash,
			deviceName,
			product,
			iosVersion,
			now,
			now
		);
		return { ok: true, status: 'ready' };
	}

	if ((published?.devices.size ?? 0) >= APPLE_DEVICE_LIMIT) {
		return { ok: false, code: 'cap', message: `The club's Apple Developer account has reached Apple's ${APPLE_DEVICE_LIMIT}-iPhone annual limit. Tell an exec.` };
	}

	const token = env.HIVE_DISPATCH_TOKEN || env.GITHUB_DISPATCH_TOKEN;
	if (!token) {
		await saveFailure(env.DB, member.id, udidHash, deviceName, product, iosVersion, 'Missing GitHub dispatch token on the Hub Worker.', now);
		return { ok: false, code: 'token', message: 'Device registration is not configured yet (missing GitHub dispatch token). Tell an exec.' };
	}

	try {
		await dispatchPhoneWorkflow(token, udid, deviceName, fetcher);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		await saveFailure(env.DB, member.id, udidHash, deviceName, product, iosVersion, msg, now);
		return { ok: false, code: 'dispatch', message: `Could not start the signed iPhone build (${msg}). Tell an exec.` };
	}

	await run(
		env.DB,
		`INSERT INTO hive_iphones (member_id, udid_hash, device_name, product, ios_version, status, error, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, 'building', '', ?, ?)
		 ON CONFLICT(udid_hash) DO UPDATE SET
		   member_id = excluded.member_id,
		   device_name = CASE WHEN excluded.device_name != '' THEN excluded.device_name ELSE hive_iphones.device_name END,
		   product = CASE WHEN excluded.product != '' THEN excluded.product ELSE hive_iphones.product END,
		   ios_version = CASE WHEN excluded.ios_version != '' THEN excluded.ios_version ELSE hive_iphones.ios_version END,
		   status = 'building', error = '', updated_at = excluded.updated_at`,
		member.id,
		udidHash,
		deviceName,
		product,
		iosVersion,
		now,
		now
	);
	return { ok: true, status: 'building' };
}

async function saveFailure(db: D1Database, memberId: number, udidHash: string, deviceName: string, product: string, iosVersion: string, error: string, now: string) {
	await run(
		db,
		`INSERT INTO hive_iphones (member_id, udid_hash, device_name, product, ios_version, status, error, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, 'failed', ?, ?, ?)
		 ON CONFLICT(udid_hash) DO UPDATE SET
		   member_id = excluded.member_id,
		   status = 'failed', error = excluded.error, updated_at = excluded.updated_at`,
		memberId,
		udidHash,
		deviceName,
		product,
		iosVersion,
		error.slice(0, 300),
		now,
		now
	);
}
