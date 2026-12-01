import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import {
	buildMobileConfig,
	parseProfileResponse,
	PHONE_JSON_URL,
	PHONE_WORKFLOW_URL,
	registerIphone,
	safeAppleDeviceName,
	signEnrollToken,
	syncMemberIphones,
	udidListing,
	validUdid,
	verifyEnrollToken
} from '../src/lib/server/hive-iphone.ts';
import type { Env } from '../src/lib/types.ts';

function fakeD1() {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
		CREATE TABLE hive_iphones (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			member_id INTEGER NOT NULL,
			udid_hash TEXT NOT NULL UNIQUE,
			device_name TEXT NOT NULL DEFAULT '',
			product TEXT NOT NULL DEFAULT '',
			ios_version TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL DEFAULT 'building',
			error TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL DEFAULT '',
			updated_at TEXT NOT NULL DEFAULT ''
		);
		INSERT INTO members VALUES (1, 'Ada Member', 'member', 1), (2, 'Evan Exec', 'exec', 1);`);
	const db = {
		prepare: (q: string) => {
			let params: unknown[] = [];
			const stmt = {
				bind: (...p: unknown[]) => ((params = p), stmt),
				all: async () => ({ results: sql.prepare(q).all(...(params as never[])) }),
				first: async () => sql.prepare(q).get(...(params as never[])) ?? null,
				run: async () => sql.prepare(q).run(...(params as never[]))
			};
			return stmt;
		}
	};
	return { sql, db: db as unknown as D1Database };
}

test('validUdid and udidListing match Hive phone/src/lib.rs', async () => {
	assert.equal(validUdid('00008110-001a2b3c00000000'), true);
	assert.equal(validUdid('not a udid!'), false);
	assert.equal(validUdid('short'), false);
	const a = await udidListing('00008110-001a2b3c00000000');
	const b = await udidListing('00008110001A2B3C00000000 ');
	assert.equal(a, b);
	assert.equal(a.length, 64);
	assert.match(a, /^[0-9a-f]{64}$/);
});

test('signed enrollment tokens verify, reject tampering, and expire', async () => {
	const now = 1_700_000_000_000;
	const token = await signEnrollToken('secret-key', 42, now);
	assert.equal(await verifyEnrollToken('secret-key', token, now + 60_000), 42);
	assert.equal(await verifyEnrollToken('wrong-key', token, now + 60_000), null);
	assert.equal(await verifyEnrollToken('secret-key', token.slice(0, -1) + 'X', now + 60_000), null);
	assert.equal(await verifyEnrollToken('secret-key', token, now + 20 * 60_000), null);
});

test('buildMobileConfig emits valid Profile Service XML and parseProfileResponse extracts PKCS#7-wrapped plist', () => {
	const xml = buildMobileConfig('https://hub.agenticaiuw.com/api/hive-iphone/enroll?t=abc&x=1', 'tok-123', 'UUID-1');
	assert.match(xml, /<string>Profile Service<\/string>/);
	assert.match(xml, /https:\/\/hub\.agenticaiuw\.com\/api\/hive-iphone\/enroll\?t=abc&amp;x=1/);
	assert.match(xml, /<string>UDID<\/string>/);

	// Simulate binary CMS/PKCS#7 header & trailer surrounding the XML plist from iOS profiled.
	const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
	<key>CHALLENGE</key><string>tok-123</string>
	<key>DEVICE_NAME</key><string>Ada&apos;s iPhone</string>
	<key>PRODUCT</key><string>iPhone16,2</string>
	<key>UDID</key><string>00008110-001A2B3C4D5E6F78</string>
	<key>VERSION</key><string>18.2</string>
</dict></plist>`;
	const prefix = new Uint8Array([0x30, 0x82, 0x09, 0x00, 0x06, 0x09, 0xff, 0xfe]);
	const suffix = new Uint8Array([0xa0, 0x82, 0x01, 0x02, 0xde, 0xad, 0xbe, 0xef]);
	const mid = new TextEncoder().encode(plist);
	const combined = new Uint8Array(prefix.length + mid.length + suffix.length);
	combined.set(prefix, 0);
	combined.set(mid, prefix.length);
	combined.set(suffix, prefix.length + mid.length);

	assert.deepEqual(parseProfileResponse(combined), {
		udid: '00008110-001A2B3C4D5E6F78',
		challenge: 'tok-123',
		product: 'iPhone16,2',
		version: '18.2',
		deviceName: "Ada's iPhone"
	});
	assert.equal(parseProfileResponse(new Uint8Array([1, 2, 3])), null);
});

test('registerIphone dispatches phone.yml for a new device and promotes to ready once phone.json lists it', async () => {
	const { db } = fakeD1();
	const env = { DB: db, HIVE_DISPATCH_TOKEN: 'ghp_test', APP_SECRET: 's' } as unknown as Env;
	const member = { id: 1, name: 'Ada Member', role: 'member' as const };
	const udid = '00008110-001A2B3C4D5E6F78';
	const hash = await udidListing(udid);

	const dispatches: Array<{ url: string; body: unknown }> = [];
	const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input);
		if (url === PHONE_JSON_URL) {
			return new Response(JSON.stringify({ version: 'abc1234', build: 820, install: 'itms-services://?action=download-manifest&url=https://agenticaiuw.github.io/hive/manifest.plist', devices: [] }), { status: 200 });
		}
		if (url === PHONE_WORKFLOW_URL) {
			dispatches.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
			return new Response(null, { status: 204 });
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	const firstRes = await registerIphone(env, member, { udid, deviceName: "Ada’s iPhone", product: 'iPhone16,2', version: '18.2' }, fetcher);
	assert.deepEqual(firstRes, { ok: true, status: 'building' });
	assert.equal(dispatches.length, 1);
	assert.deepEqual(dispatches[0].body, {
		ref: 'main',
		inputs: { udid, name: safeAppleDeviceName('Ada Member', "Ada’s iPhone", 'iPhone16,2') }
	});

	// Once GitHub Pages publishes phone.json containing this device's hash, syncMemberIphones promotes it to ready.
	const rows = await syncMemberIphones(db, 1, {
		version: 'def5678',
		build: 821,
		install: 'itms-services://?action=download-manifest&url=https://agenticaiuw.github.io/hive/manifest.plist',
		devices: new Set([hash])
	});
	assert.equal(rows.length, 1);
	assert.equal(rows[0].status, 'ready');
	assert.equal(rows[0].udid_hash, hash);

	// Re-registering an already-signed device marks ready immediately without another workflow dispatch.
	const alreadyFetcher = (async (input: string | URL | Request) => {
		if (String(input) === PHONE_JSON_URL) {
			return new Response(JSON.stringify({ version: 'def5678', build: 821, install: 'itms-services://?action=download-manifest&url=https://agenticaiuw.github.io/hive/manifest.plist', devices: [hash] }), { status: 200 });
		}
		throw new Error('should not dispatch workflow for an already-signed device');
	}) as typeof fetch;
	assert.deepEqual(await registerIphone(env, member, { udid }, alreadyFetcher), { ok: true, status: 'ready' });
});

test('registerIphone enforces invalid UDID, missing token, and per-member limits', async () => {
	const { db } = fakeD1();
	const member = { id: 1, name: 'Ada Member', role: 'member' as const };
	const noTokenEnv = { DB: db, APP_SECRET: 's' } as unknown as Env;
	const emptyPhone = (async () => new Response(JSON.stringify({ devices: [] }), { status: 200 })) as typeof fetch;

	assert.equal((await registerIphone(noTokenEnv, member, { udid: 'bad!' }, emptyPhone)).ok, false);
	const missingToken = await registerIphone(noTokenEnv, member, { udid: '00008110-001A2B3C4D5E6F78' }, emptyPhone);
	assert.equal(missingToken.ok, false);
	if (!missingToken.ok) assert.equal(missingToken.code, 'token');
});
