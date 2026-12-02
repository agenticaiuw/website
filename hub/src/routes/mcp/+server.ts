import { json, redirect } from '@sveltejs/kit';
import { ERRORS, FLASH } from '$lib/flash';
import { bearerMember } from '$lib/server/auth';
import { loadViewer } from '$lib/server/db';
import { badgerDiscordMember } from '$lib/server/discord-member';
import { handleMcpMessage, type JsonRpcRequest, type McpDispatch } from '$lib/server/mcp';
import type { RequestHandler } from './$types';

const CORS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'POST, OPTIONS',
	'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, X-Badger-Discord-Id, X-Badger-Discord-Username'
};

export const OPTIONS: RequestHandler = () => new Response(null, { status: 204, headers: CORS });

/**
 * Stateless Streamable HTTP MCP endpoint. Clients expecting an SSE stream get 405 per spec;
 * browsers opening /mcp directly are guided to /connect.
 */
export const GET: RequestHandler = ({ request }) => {
	if (request.headers.get('Accept')?.includes('text/event-stream')) {
		return new Response('SSE stream not offered; send JSON-RPC POST requests to /mcp.', {
			status: 405,
			headers: { ...CORS, Allow: 'POST, OPTIONS' }
		});
	}
	redirect(302, '/connect');
};

export const POST: RequestHandler = async (event) => {
	const badger = await badgerDiscordMember(event.locals.env, event.request);
	if (badger.isBadger && !badger.member) {
		const who = badger.username ? `@${badger.username}` : badger.discordId || 'this Discord account';
		return json(
			{
				jsonrpc: '2.0',
				id: null,
				error: {
					code: -32001,
					message: `No active Hub account matches ${who}. Add your Discord username on your Hub profile (https://hub.agenticaiuw.com) to use Hub actions from Discord.`
				}
			},
			{ status: 403, headers: CORS }
		);
	}
	const member = badger.isBadger ? badger.member : await bearerMember(event);
	if (!member) {
		return json(
			{ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized. Pass Authorization: Bearer <token>.' } },
			{ status: 401, headers: { ...CORS, 'WWW-Authenticate': 'Bearer realm="Agentic AI UW Hub"' } }
		);
	}
	let payload: unknown;
	try {
		payload = await event.request.json();
	} catch {
		return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON.' } }, { status: 400, headers: CORS });
	}
	const authHeader = event.request.headers.get('Authorization') ?? '';
	const forwardHeaders: Record<string, string> = { Authorization: authHeader, Accept: 'application/json' };
	if (badger.isBadger) {
		if (badger.discordId) forwardHeaders['X-Badger-Discord-Id'] = badger.discordId;
		if (badger.username) forwardHeaders['X-Badger-Discord-Username'] = badger.username;
	}
	const dispatch: McpDispatch = async (path, fields = {}) => {
		if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Path must start with /.');
		const body = new FormData();
		for (const [k, v] of Object.entries(fields)) {
			if (v === undefined || v === null) continue;
			if (Array.isArray(v)) {
				for (const item of v) if (item !== undefined && item !== null) body.append(k, String(item));
			} else if (typeof v === 'boolean') {
				if (v) body.append(k, '1');
			} else {
				body.append(k, String(v));
			}
		}
		const res = await event.fetch(path, {
			method: 'POST',
			headers: forwardHeaders,
			body,
			redirect: 'manual'
		});
		const loc = res.headers.get('Location') ?? '';
		if (res.status >= 300 && res.status < 400 && loc) {
			const u = new URL(loc, event.url.origin);
			const errKey = u.searchParams.get('error');
			if (errKey) throw new Error(ERRORS[errKey] ?? `Action failed (${errKey}).`);
			const okKey = u.searchParams.get('ok');
			return { ok: true, notice: (okKey && FLASH[okKey]) || 'Done.', location: u.pathname + u.search };
		}
		if (!res.ok) {
			const text = (await res.text().catch(() => '')).slice(0, 300);
			throw new Error(text || `Action failed (${res.status}).`);
		}
		const ct = res.headers.get('Content-Type') ?? '';
		if (ct.includes('application/json')) return await res.json();
		return { ok: true, status: res.status };
	};

	const viewer = await loadViewer(event.locals.env.DB, member);
	if (Array.isArray(payload)) {
		const responses = (await Promise.all(payload.map((m) => handleMcpMessage(event.locals.env, viewer, m as JsonRpcRequest, dispatch)))).filter(Boolean);
		if (!responses.length) return new Response(null, { status: 202, headers: CORS });
		return json(responses, { headers: CORS });
	}
	const response = await handleMcpMessage(event.locals.env, viewer, payload as JsonRpcRequest, dispatch);
	if (!response) return new Response(null, { status: 202, headers: CORS });
	return json(response, { headers: CORS });
};
