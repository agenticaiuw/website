import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { syncRolesFromHub } from '../src/roles.ts';
import { serializeDiscordMessage, pushDiscordSyncToHub } from '../src/hub.ts';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const GUILD = '1496046349894811758';
const TOKEN = 'test-bot-token';
const ENV = { DISCORD_BOT_TOKEN: TOKEN, CLUB_GUILD_ID: GUILD };

test('syncRolesFromHub adds/removes only managedRoles, preserves unmanaged roles, and never posts messages', async () => {
	const writes = [];
	const roles = [
		{ id: GUILD, name: '@everyone', position: 0, managed: false },
		{ id: '10', name: 'Exec', position: 5, managed: false },
		{ id: '11', name: 'Lead', position: 4, managed: false },
		{ id: '12', name: 'Hardware', position: 3, managed: false },
		{ id: '13', name: 'Cloud', position: 2, managed: false },
		{ id: '99', name: 'Nitro Booster', position: 6, managed: false },
		{ id: '88', name: 'Badger Bot', position: 7, managed: true },
	];
	const members = [
		{ user: { id: '1001', username: 'alice_hw', global_name: 'Alice' }, nick: 'Alice Chen', roles: ['13', '99'] },
		{ user: { id: '1002', username: 'bob_cloud', global_name: 'Bob' }, nick: null, roles: ['10', '13'] },
	];

	globalThis.fetch = async (url, opts = {}) => {
		const path = new URL(url).pathname.replace('/api/v10', '');
		const method = opts.method ?? 'GET';
		assert.equal(path.includes('/messages'), false, `never posts messages: ${method} ${path}`);
		if (method === 'GET' && path === `/guilds/${GUILD}/roles`) return Response.json(roles);
		if (method === 'GET' && path.startsWith(`/guilds/${GUILD}/members`)) return Response.json(members);
		writes.push({ method, path });
		return new Response(null, { status: 204 });
	};

	const result = await syncRolesFromHub(ENV, {
		managedRoles: ['Exec', 'Lead', 'Hardware', 'Cloud', 'MissingRole'],
		members: [
			{ discord: '@alice_hw', roles: ['Lead', 'Hardware'] },
			{ discord: 'bob_cloud', roles: ['Exec', 'Cloud'] },
			{ discord: 'ghost_user', roles: ['Hardware'] },
		],
	});

	assert.equal(result.ok, true);
	assert.equal(result.matched, 2);
	assert.deepEqual(result.unmatched, ['ghost_user']);
	assert.deepEqual(result.missingRoles, ['MissingRole']);
	assert.equal(result.added, 2); // Lead + Hardware for Alice
	assert.equal(result.removed, 1); // Cloud removed from Alice (Nitro Booster 99 preserved!)
	assert.equal(result.unchanged, 1); // Bob unchanged
	assert.deepEqual(result.errors, []);
	assert.deepEqual(writes, [
		{ method: 'PUT', path: `/guilds/${GUILD}/members/1001/roles/11` },
		{ method: 'PUT', path: `/guilds/${GUILD}/members/1001/roles/12` },
		{ method: 'DELETE', path: `/guilds/${GUILD}/members/1001/roles/13` },
	]);
});

test('syncRolesFromHub dryRun computes diff without calling Discord write endpoints', async () => {
	const writes = [];
	globalThis.fetch = async (url, opts = {}) => {
		const path = new URL(url).pathname.replace('/api/v10', '');
		const method = opts.method ?? 'GET';
		if (method === 'GET' && path === `/guilds/${GUILD}/roles`) return Response.json([{ id: '12', name: 'Hardware', position: 3 }]);
		if (method === 'GET' && path.startsWith(`/guilds/${GUILD}/members`)) return Response.json([{ user: { id: '1001', username: 'alice' }, roles: [] }]);
		writes.push({ method, path });
		return new Response(null, { status: 204 });
	};
	const result = await syncRolesFromHub(ENV, {
		managedRoles: ['Hardware'],
		members: [{ discord: 'alice', roles: ['Hardware'] }],
		dryRun: true,
	});
	assert.equal(result.added, 1);
	assert.equal(writes.length, 0);
});

test('serializeDiscordMessage and pushDiscordSyncToHub format and post signed archive batches', async () => {
	const msg = serializeDiscordMessage({
		id: '1581174437405786112',
		channel_id: '100000000000000001',
		content: 'Check the new PR',
		timestamp: '2026-12-11T22:00:00.000Z',
		author: { id: '2001', username: 'evanliu', global_name: 'Evan' },
		member: { nick: 'Evan Liu' },
		attachments: [{ id: 'a1', filename: 'spec.pdf', url: 'https://cdn.discordapp.com/spec.pdf', size: 1024 }],
	});
	assert.equal(msg.author_name, 'Evan Liu');
	assert.equal(msg.author_username, 'evanliu');
	assert.equal(msg.attachments.length, 1);

	let seenAuth = '';
	let seenUrl = '';
	globalThis.fetch = async (url, opts = {}) => {
		seenUrl = String(url);
		seenAuth = opts.headers?.Authorization ?? '';
		return Response.json({ ok: true });
	};
	const pushed = await pushDiscordSyncToHub({ HUB_TOKEN: 'hub-sec' }, { messages: [msg] });
	assert.equal(pushed.ok, true);
	assert.equal(seenUrl, 'https://hub.agenticaiuw.com/api/bot/discord-sync');
	assert.equal(seenAuth, 'Bearer hub-sec');
});
