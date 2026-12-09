// The club's meetings and events, read live from the hub, the one place they're
// kept. The hub decides what the asker sees: it matches their Discord names to
// the roster and shows the meetings they'd see there.
import type { DiscordMessage } from "./discord.ts";
import type { FunctionTool } from "./openai.ts";

const HUB = "https://hub.agenticaiuw.com";
const TIMEOUT_MS = 8_000;
const MCP_TIMEOUT_MS = 15_000;

export async function hubMeetings(env: Env, message: DiscordMessage, exec: boolean, from?: unknown, to?: unknown): Promise<string> {
	const names = [message.author.username, message.author.global_name, message.member?.nick]
		.filter((n): n is string => Boolean(n))
		.map((n) => n.replace(/,/g, " "));
	const query = new URLSearchParams({ discord: names.join(","), exec: exec ? "1" : "0" });
	if (typeof from === "string" && from) query.set("from", from);
	if (typeof to === "string" && to) query.set("to", to);
	try {
		const res = await fetch(`${HUB}/api/bot/meetings?${query}`, {
			headers: { Authorization: `Bearer ${env.HUB_TOKEN}` },
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		const text = await res.text();
		if (res.status === 400) return text;
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		return text;
	} catch (error) {
		console.error("hub meetings unreachable", String(error));
		return `The hub's meetings couldn't be loaded just now. Say you couldn't check, and point people to ${HUB}/meetings.`;
	}
}

/**
 * The club's Handbook, read live from the hub: how the club works, its teams, meetings, money and
 * decisions, each written once and kept current there. Execs also get the exec-only pages.
 */
export async function hubHandbook(env: Env, exec: boolean): Promise<string> {
	try {
		const res = await fetch(`${HUB}/api/bot/knowledge?exec=${exec ? "1" : "0"}`, {
			headers: { Authorization: `Bearer ${env.HUB_TOKEN}` },
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		return await res.text();
	} catch (error) {
		console.error("hub handbook unreachable", String(error));
		return `The hub's Handbook couldn't be loaded just now. Say you couldn't check, and point people to ${HUB}/handbook.`;
	}
}

async function callHubMcp(
	env: Env,
	message: DiscordMessage,
	method: string,
	params?: Record<string, unknown>,
): Promise<{ ok: true; result: unknown } | { ok: false; error: string }> {
	if (!env.HUB_TOKEN) return { ok: false, error: "HUB_TOKEN is not configured on Badger." };
	try {
		const res = await fetch(`${HUB}/mcp`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${env.HUB_TOKEN}`,
				"Content-Type": "application/json",
				Accept: "application/json",
				"X-Badger-Discord-Id": message.author.id,
				"X-Badger-Discord-Username": message.author.username,
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) }),
			signal: AbortSignal.timeout(MCP_TIMEOUT_MS),
		});
		const data = (await res.json().catch(() => null)) as { result?: unknown; error?: { message?: string } } | null;
		if (!res.ok || data?.error) {
			return { ok: false, error: data?.error?.message || `Hub MCP error (HTTP ${res.status})` };
		}
		return { ok: true, result: data?.result };
	} catch (error) {
		console.error("hub mcp unreachable", String(error));
		return { ok: false, error: "Could not reach the Hub MCP endpoint right now." };
	}
}

/**
 * Hub MCP tools scoped to the Discord sender's linked Hub account.
 * The Hub verifies Badger's shared token and resolves the member strictly from
 * Discord's authenticated user ID / username, enforcing their exact Hub permissions.
 */
export function hubMcpTools(env: Env, message: DiscordMessage): FunctionTool[] {
	const listTools: FunctionTool = {
		name: "hub_list_tools",
		description:
			"List the Agentic AI UW Hub MCP tools available to the person asking (tasks, board tasks, meetings, teams, people, knowledge base, outreach, email, etc.). Call this first when they ask to view or change something in the Hub so you know the exact tool names and parameters allowed for their Hub account.",
		parameters: {
			type: "object",
			properties: {
				filter: { type: "string", description: "Optional keyword to filter tool names/descriptions (e.g. 'task', 'meeting', 'team')." },
			},
		},
		async run(args) {
			const res = await callHubMcp(env, message, "tools/list");
			if (!res.ok) return res.error;
			const tools = ((res.result as { tools?: Array<{ name: string; description?: string; inputSchema?: unknown }> })?.tools ?? []);
			const q = typeof args.filter === "string" ? args.filter.trim().toLowerCase() : "";
			const filtered = q
				? tools.filter((t) => t.name.toLowerCase().includes(q) || (t.description ?? "").toLowerCase().includes(q))
				: tools;
			if (!filtered.length) return q ? `No Hub MCP tools matched "${q}".` : "No Hub MCP tools available.";
			return filtered
				.map((t) => `- ${t.name}: ${t.description ?? ""}\n  schema: ${JSON.stringify(t.inputSchema ?? {})}`)
				.join("\n");
		},
	};

	const callTool: FunctionTool = {
		name: "hub_call_tool",
		description:
			"Run a Hub MCP tool on behalf of the person asking, using their linked Hub account and permissions. Always check hub_list_tools first if you aren't sure of the exact tool name or arguments.",
		parameters: {
			type: "object",
			properties: {
				name: { type: "string", description: "Exact Hub MCP tool name (from hub_list_tools)." },
				arguments: { type: "object", description: "Arguments object for the tool." },
			},
			required: ["name"],
		},
		async run(args) {
			const name = typeof args.name === "string" ? args.name.trim() : "";
			if (!name) return "Tool name is required.";
			const toolArgs = args.arguments && typeof args.arguments === "object" ? (args.arguments as Record<string, unknown>) : {};
			const res = await callHubMcp(env, message, "tools/call", { name, arguments: toolArgs });
			if (!res.ok) return res.error;
			const content = (res.result as { content?: Array<{ type?: string; text?: string }>; isError?: boolean })?.content;
			if (Array.isArray(content)) {
				const text = content.map((c) => c.text ?? "").filter(Boolean).join("\n");
				if (text) return text;
			}
			return JSON.stringify(res.result ?? { ok: true });
		},
	};

	return [listTools, callTool];
}
