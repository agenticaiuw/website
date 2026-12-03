import { error } from '@sveltejs/kit';
import { ERRORS, FLASH } from '$lib/flash';
import { all } from '$lib/server/db';
import { availableTools, handleMcpMessage, type McpDispatch } from '$lib/server/mcp';
import type { RequestHandler } from './$types';

const ASSISTANT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

const CORE_TOOLS = new Set([
	'list_teams',
	'get_team',
	'create_subteam',
	'add_team_member',
	'update_team_member',
	'remove_team_member',
	'list_people',
	'list_tasks',
	'create_task',
	'edit_task',
	'update_task_status',
	'create_board_task',
	'edit_board_task',
	'list_meetings',
	'get_meeting',
	'create_meeting',
	'add_meeting_agenda',
	'list_knowledge',
	'get_knowledge',
	'create_knowledge_page',
	'save_knowledge_page',
	'list_contacts',
	'create_contact',
	'update_contact'
]);

type AiToolCall = {
	id?: string;
	name?: string;
	arguments?: Record<string, unknown> | string;
	function?: { name: string; arguments: Record<string, unknown> | string };
};

type AiResponse = {
	response?: string;
	tool_calls?: AiToolCall[];
	choices?: Array<{
		message?: {
			content?: string;
			tool_calls?: AiToolCall[];
		};
	}>;
};

/** Coerce numeric string fields (like team_id: "7") into real numbers when the tool schema expects integer/number. */
function coerceArgs(args: Record<string, unknown>, schema?: Record<string, unknown>): Record<string, unknown> {
	const props = (schema?.properties ?? {}) as Record<string, { type?: string }>;
	const out: Record<string, unknown> = { ...args };
	for (const [k, v] of Object.entries(out)) {
		const expected = props[k]?.type;
		if ((expected === 'integer' || expected === 'number') && typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) {
			out[k] = Number(v.trim());
		}
	}
	return out;
}

/** Streams live NDJSON progress events while running Hub MCP tools on behalf of the authenticated viewer. */
export const POST: RequestHandler = async (event) => {
	const { env, viewer } = event.locals;
	if (!env.AI) error(503, 'Workers AI is not configured.');

	let body: { prompt?: string; context?: string };
	try {
		body = (await event.request.json()) as { prompt?: string; context?: string };
	} catch {
		error(400, 'Invalid JSON body.');
	}
	const prompt = String(body.prompt ?? '').trim().slice(0, 1000);
	const context = String(body.context ?? '').trim().slice(0, 1800);
	if (!prompt) {
		return new Response(JSON.stringify({ type: 'error', message: 'Enter an instruction.' }) + '\n', {
			status: 400,
			headers: { 'content-type': 'application/x-ndjson' }
		});
	}

	const dispatch: McpDispatch = async (path, fields = {}) => {
		if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Path must start with /.');
		const fd = new FormData();
		for (const [k, v] of Object.entries(fields)) {
			if (v === undefined || v === null) continue;
			if (Array.isArray(v)) {
				for (const item of v) if (item !== undefined && item !== null) fd.append(k, String(item));
			} else if (typeof v === 'boolean') {
				if (v) fd.append(k, '1');
			} else {
				fd.append(k, String(v));
			}
		}
		const res = await event.fetch(path, {
			method: 'POST',
			headers: { Accept: 'application/json' },
			body: fd,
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

	const encoder = new TextEncoder();

	const stream = new ReadableStream({
		async start(controller) {
			const emit = (obj: Record<string, unknown>) => {
				controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
			};

			try {
				emit({ type: 'status', text: 'Loading Hub teams & subteams context…' });
				const [teams, subteams] = await Promise.all([
					all<{ id: number; name: string; kind: string }>(env.DB, 'SELECT id, name, kind FROM teams WHERE archived = 0 ORDER BY name').catch(() => []),
					all<{ id: number; team_id: number; name: string }>(env.DB, 'SELECT id, team_id, name FROM subteams WHERE archived = 0 ORDER BY name').catch(() => [])
				]);
				const teamSummary = teams
					.map((t) => {
						const subs = subteams.filter((s) => s.team_id === t.id).map((s) => `${s.name} (subteam_id=${s.id})`);
						return `- ${t.name} (team_id=${t.id})${subs.length ? ` — subteams: ${subs.join(', ')}` : ' — no subteams yet'}`;
					})
					.join('\n');

				const allowed = availableTools(viewer).filter((t) => CORE_TOOLS.has(t.name));
				const schemaByName = new Map(allowed.map((t) => [t.name, t.inputSchema]));
				const tools = allowed.map((t) => ({
					type: 'function',
					function: {
						name: t.name,
						description: t.description.slice(0, 260),
						parameters: t.inputSchema
					}
				}));

				const messages: Array<Record<string, unknown>> = [
					{
						role: 'system',
						content: `You are Badge, the warm, upbeat, and slightly playful AI mascot and assistant of Agentic AI UW (a student organization at UW-Madison that builds agentic AI), acting on behalf of ${viewer.name} (${viewer.role}).
Live Hub teams & subteams right now:
${teamSummary}

Rules:
- Talk like a friendly club teammate who is genuinely excited about what people are building — natural, concise (1-2 short sentences), never stiff or robotic.
- Use the exact integer IDs above (e.g. team_id=7 for Product Design). Never guess IDs.
- Only say you created or updated something if the tool call actually succeeded. If a tool returns an error, report the exact error honestly.
- When finished, include clickable Markdown links like [Product Design](/teams/7).`
					},
					{
						role: 'user',
						content: context ? `Current context:\n${context}\n\nInstruction: ${prompt}` : prompt
					}
				];

				const steps: { tool: string; args: Record<string, unknown>; ok: boolean; summary: string }[] = [];
				let finalReply = '';
				let rpcId = 1;

				for (let round = 0; round < 5; round++) {
					emit({ type: 'status', text: round === 0 ? 'Planning Hub MCP actions…' : 'Reviewing tool results…' });
					const raw = (await env.AI.run(ASSISTANT_MODEL, {
						messages,
						tools,
						max_tokens: 700
					})) as AiResponse;

					const choiceMsg = raw?.choices?.[0]?.message;
					const calls = choiceMsg?.tool_calls ?? raw?.tool_calls ?? [];
					const text = (choiceMsg?.content ?? raw?.response ?? '').trim();

					if (!calls.length) {
						finalReply = text || (steps.length ? 'Done.' : 'No action was taken.');
						break;
					}

					messages.push({
						role: 'assistant',
						content: text || '',
						tool_calls: calls.map((c, idx) => {
							const fnName = c.function?.name ?? c.name ?? '';
							const fnArgs = c.function?.arguments ?? c.arguments ?? {};
							return {
								id: c.id ?? `call_${round}_${idx}`,
								type: 'function',
								function: {
									name: fnName,
									arguments: typeof fnArgs === 'string' ? fnArgs : JSON.stringify(fnArgs)
								}
							};
						})
					});

					for (let idx = 0; idx < calls.length; idx++) {
						const c = calls[idx];
						const name = c.function?.name ?? c.name ?? '';
						const rawArgs = c.function?.arguments ?? c.arguments ?? {};
						let parsedArgs: Record<string, unknown> = {};
						if (typeof rawArgs === 'string') {
							try {
								parsedArgs = JSON.parse(rawArgs) as Record<string, unknown>;
							} catch {
								parsedArgs = {};
							}
						} else if (rawArgs && typeof rawArgs === 'object') {
							parsedArgs = rawArgs;
						}
						const args = coerceArgs(parsedArgs, schemaByName.get(name));
						const argPreview = Object.entries(args)
							.map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
							.join(', ')
							.slice(0, 80);
						emit({ type: 'status', text: `Running ${name}(${argPreview})…` });

						const callId = c.id ?? `call_${round}_${idx}`;
						const res = await handleMcpMessage(
							env,
							viewer,
							{ jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name, arguments: args } },
							dispatch
						);
						const isErr = Boolean(res?.error) || Boolean((res?.result as { isError?: boolean } | undefined)?.isError);
						const resultText = res?.error
							? res.error.message
							: ((res?.result as { content?: { text?: string }[] } | undefined)?.content ?? [])
									.map((x) => x.text ?? '')
									.join('\n')
									.slice(0, 2500);

						const step = {
							tool: name,
							args,
							ok: !isErr,
							summary: (argPreview ? `${argPreview} → ` : '') + (resultText.slice(0, 140) || (isErr ? 'Failed' : 'OK'))
						};
						steps.push(step);
						emit({ type: 'step', step });

						messages.push({
							role: 'tool',
							tool_call_id: callId,
							name,
							content: resultText || (isErr ? 'Error' : 'OK')
						});
					}
				}

				if (!finalReply) {
					finalReply = steps.length
						? `Completed ${steps.filter((s) => s.ok).length}/${steps.length} actions.`
						: 'Could not complete that request.';
				}
				emit({ type: 'done', reply: finalReply, steps });
			} catch (e) {
				emit({ type: 'error', message: e instanceof Error ? e.message : 'Hub AI failed.' });
			} finally {
				controller.close();
			}
		}
	});

	return new Response(stream, {
		headers: {
			'content-type': 'application/x-ndjson',
			'cache-control': 'no-cache'
		}
	});
};
