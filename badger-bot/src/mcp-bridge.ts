// Bridges Badger/Badge's in-Worker FunctionTools to @google/gemini-cli running
// inside the Cloudflare Sandbox container via Streamable HTTP MCP (JSON-RPC 2.0).
import type { FunctionTool } from "./openai.ts";
import { sharedSecret } from "./secrets.ts";

const MCP_PROTOCOL_VERSION = "2025-03-26";

export interface McpRpcResponse {
	jsonrpc: "2.0";
	id: string | number | null;
	result?: unknown;
	error?: { code: number; message: string };
}

function constantTimeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

/** Signs a per-run MCP bridge token scoped to one session ID. */
export async function mcpBridgeToken(discordBotToken: string, sessionId: string): Promise<string> {
	return sharedSecret(discordBotToken, `mcp-bridge:${sessionId}`);
}

/** Verifies the Authorization: Bearer <token> header on an MCP bridge request. */
export async function verifyMcpBridgeToken(discordBotToken: string, sessionId: string, authHeader: string | null): Promise<boolean> {
	const prefix = "Bearer ";
	if (!authHeader?.startsWith(prefix)) return false;
	const expected = await mcpBridgeToken(discordBotToken, sessionId);
	return constantTimeEqual(authHeader.slice(prefix.length).trim(), expected);
}

/** Handles one JSON-RPC 2.0 MCP message against a live list of FunctionTools. */
export async function handleMcpRequest(tools: FunctionTool[], raw: unknown): Promise<McpRpcResponse | null> {
	const req = (raw && typeof raw === "object" ? raw : {}) as {
		id?: string | number | null;
		method?: string;
		params?: Record<string, unknown>;
	};
	const id = req.id ?? null;
	const method = String(req.method ?? "");

	// Notifications have no response body.
	if (method.startsWith("notifications/")) return null;

	if (method === "initialize") {
		return {
			jsonrpc: "2.0",
			id,
			result: {
				protocolVersion: MCP_PROTOCOL_VERSION,
				capabilities: { tools: {} },
				serverInfo: { name: "badge-tools", version: "1.0.0" },
			},
		};
	}

	if (method === "ping") {
		return { jsonrpc: "2.0", id, result: {} };
	}

	if (method === "tools/list") {
		return {
			jsonrpc: "2.0",
			id,
			result: {
				tools: tools.map((t) => ({
					name: t.name,
					description: t.description,
					inputSchema: t.parameters,
				})),
			},
		};
	}

	if (method === "tools/call") {
		const name = String(req.params?.name ?? "");
		const tool = tools.find((t) => t.name === name);
		if (!tool) {
			return {
				jsonrpc: "2.0",
				id,
				result: {
					isError: true,
					content: [{ type: "text", text: `Error: there is no tool named ${name}.` }],
				},
			};
		}
		try {
			const args = (req.params?.arguments && typeof req.params.arguments === "object" ? req.params.arguments : {}) as Record<string, unknown>;
			const output = await tool.run(args);
			return {
				jsonrpc: "2.0",
				id,
				result: {
					content: [{ type: "text", text: output }],
				},
			};
		} catch (error) {
			return {
				jsonrpc: "2.0",
				id,
				result: {
					isError: true,
					content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : String(error)}` }],
				},
			};
		}
	}

	return {
		jsonrpc: "2.0",
		id,
		error: { code: -32601, message: `Method not found: ${method}` },
	};
}

/** Tracks active in-flight tool sessions inside a Durable Object while Gemini CLI runs. */
export class McpSessionRegistry {
	private sessions = new Map<string, FunctionTool[]>();

	register(sessionId: string, tools: FunctionTool[]): void {
		this.sessions.set(sessionId, tools);
	}

	unregister(sessionId: string): void {
		this.sessions.delete(sessionId);
	}

	async handle(sessionId: string, body: unknown): Promise<{ found: boolean; response: McpRpcResponse | null }> {
		const tools = this.sessions.get(sessionId);
		if (!tools) return { found: false, response: null };
		return { found: true, response: await handleMcpRequest(tools, body) };
	}
}
