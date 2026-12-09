import assert from "node:assert/strict";
import test from "node:test";
import { parseGeminiCliOutput } from "../src/gemini-output.ts";
import { McpSessionRegistry, handleMcpRequest, mcpBridgeToken, verifyMcpBridgeToken } from "../src/mcp-bridge.ts";

test("MCP bridge handles initialize, tools/list, and tools/call", async () => {
	const tools = [
		{
			name: "echo",
			description: "Echoes input text",
			parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
			async run(args) {
				return `echo:${String(args.text)}`;
			},
		},
	];

	const init = await handleMcpRequest(tools, { jsonrpc: "2.0", id: 1, method: "initialize" });
	assert.equal(init?.result?.serverInfo?.name, "badge-tools");

	const notif = await handleMcpRequest(tools, { jsonrpc: "2.0", method: "notifications/initialized" });
	assert.equal(notif, null);

	const listed = await handleMcpRequest(tools, { jsonrpc: "2.0", id: 2, method: "tools/list" });
	assert.equal(listed?.result?.tools?.length, 1);
	assert.equal(listed?.result?.tools?.[0]?.name, "echo");

	const called = await handleMcpRequest(tools, {
		jsonrpc: "2.0",
		id: 3,
		method: "tools/call",
		params: { name: "echo", arguments: { text: "hello badge" } },
	});
	assert.equal(called?.result?.content?.[0]?.text, "echo:hello badge");
});

test("MCP session registry isolates sessions and cleans up on unregister", async () => {
	const reg = new McpSessionRegistry();
	reg.register("s1", [
		{
			name: "ping_tool",
			description: "ping",
			parameters: { type: "object", properties: {} },
			async run() {
				return "pong";
			},
		},
	]);
	const hit = await reg.handle("s1", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ping_tool", arguments: {} } });
	assert.equal(hit.found, true);
	assert.equal(hit.response?.result?.content?.[0]?.text, "pong");

	reg.unregister("s1");
	const miss = await reg.handle("s1", { jsonrpc: "2.0", id: 2, method: "tools/list" });
	assert.equal(miss.found, false);
});

test("MCP bridge tokens verify only matching session and token", async () => {
	const token = await mcpBridgeToken("bot-secret-token", "sess-123");
	assert.equal(await verifyMcpBridgeToken("bot-secret-token", "sess-123", `Bearer ${token}`), true);
	assert.equal(await verifyMcpBridgeToken("bot-secret-token", "sess-999", `Bearer ${token}`), false);
	assert.equal(await verifyMcpBridgeToken("bot-secret-token", "sess-123", "Bearer wrong"), false);
});

test("parseGeminiCliOutput extracts agy JSON response and auth errors", () => {
	const ok = `{"conversation_id":"abc","status":"SUCCESS","response":"Hey! All set.\\n"}\n`;
	assert.deepEqual(parseGeminiCliOutput(ok), { text: "Hey! All set." });

	const unauth = parseGeminiCliOutput("", "authentication required");
	assert.equal(unauth.error, "agy_not_signed_in");
});
