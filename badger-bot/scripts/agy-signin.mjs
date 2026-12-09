#!/usr/bin/env node
// Signs Antigravity CLI (`agy`) into Badger Bot's Cloudflare Sandbox VM using
// the official Remote SSH OAuth flow (no API keys!).
//
// Run: npm run signin
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const PUBLIC_URL = (process.env.BADGER_PUBLIC_URL || process.env.BADGER_URL || "").replace(/\/$/, "");
if (!/^https:\/\/[^/\s]+$/.test(PUBLIC_URL)) {
	console.error("Set BADGER_PUBLIC_URL to this Worker's public https address before running signin.");
	process.exit(1);
}
const SECRETS_FILE = join(homedir(), ".config", "badger-bot", "secrets.env");

async function readDiscordToken() {
	const raw = await readFile(SECRETS_FILE, "utf8");
	const match = /^DISCORD_BOT_TOKEN=(.+)$/m.exec(raw);
	if (!match) throw new Error(`DISCORD_BOT_TOKEN not found in ${SECRETS_FILE}`);
	return match[1].trim();
}

function sign(token, label) {
	return createHmac("sha256", token).update(`badger-bot ${label}`).digest("hex");
}

function ask(question) {
	return new Promise((resolve) => {
		const rl = createInterface({ input: process.stdin, output: process.stdout });
		rl.question(question, (answer) => {
			rl.close();
			resolve(answer.trim());
		});
	});
}

async function main() {
	const token = await readDiscordToken();
	const headers = {
		"x-badger-internal": sign(token, "internal agy auth"),
		"Content-Type": "application/json",
		"User-Agent": "BadgeSignIn/1.0",
	};

	console.log("Starting Antigravity CLI sign-in inside the Sandbox VM (first install can take ~30s)...");
	const startRes = await fetch(`${PUBLIC_URL}/internal/agy-auth/start`, { method: "POST", headers });
	const startData = await startRes.json();
	if (!startRes.ok) throw new Error(`Start failed (${startRes.status}): ${JSON.stringify(startData)}`);

	if (startData.alreadySignedIn) {
		console.log("Antigravity CLI is already signed in inside the Sandbox VM and saved to R2!");
		return;
	}
	if (!startData.authUrl) {
		throw new Error(`Could not get OAuth URL from agy:\n${startData.log || "(empty log)"}`);
	}

	console.log(`\nOpen this URL in your browser to sign in to Antigravity:\n\n  ${startData.authUrl}\n`);
	if (process.platform === "darwin") execFile("open", [startData.authUrl], () => {});

	const code = await ask("Paste the authorization code from your browser: ");
	if (!code) throw new Error("No authorization code entered.");

	console.log("Completing sign-in and saving credentials to R2...");
	const finishRes = await fetch(`${PUBLIC_URL}/internal/agy-auth/code`, {
		method: "POST",
		headers,
		body: JSON.stringify({ code }),
	});
	const finishData = await finishRes.json();
	if (!finishRes.ok || !finishData.ok) {
		throw new Error(`Sign-in did not complete: ${JSON.stringify(finishData)}`);
	}
	console.log(`\nSigned in! Saved Antigravity CLI session (${finishData.bytes} bytes) to R2.`);
	console.log("Badge is now running Antigravity CLI (gemini-4-neon-medium) with no API key!");
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(1);
});
