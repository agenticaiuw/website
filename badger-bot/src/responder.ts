import { DurableObject } from "cloudflare:workers";
import { answerMention } from "./answer.ts";
import { type DiscordMessage, fetchBotId, getMessagesAfter, isNudge, sentAt } from "./discord.ts";
import { McpSessionRegistry } from "./mcp-bridge.ts";
import { channelMemory } from "./memory.ts";

const DAY_MS = 24 * 60 * 60_000;
/** Discord sends a forward's comment as a separate message right after it. */
const FORWARD_COMMENT_WAIT_MS = 4_000;
export const FORWARD_COMMENT_WITHIN_MS = 15_000;
/** How often a message waiting behind the same person's earlier one checks again. */
const WAIT_STEP_MS = 2_000;

export function responder(env: Env, messageId: string) {
	// The generated Env type can't see the class behind a same-Worker binding.
	const namespace = env.RESPONDER as DurableObjectNamespace<Responder>;
	return namespace.get(namespace.idFromName(messageId));
}

type State = "queued" | "done";

/**
 * Answers one mention, in a Durable Object alarm: a Worker can only keep
 * working 30 seconds after it responds, while an alarm can run 15 minutes.
 * One instance per Discord message, so questions are answered in parallel and
 * a gateway replay of the same message is answered only once.
 *
 * Each person gets one answer at a time per channel, oldest message first: a
 * message sent while their earlier one is being answered waits for that
 * answer, then sees it. A bare "@Badger" sent while they waited was answered
 * by that reply, so it gets none of its own.
 */
export class Responder extends DurableObject<Env> {
	private mcpSessions = new McpSessionRegistry();

	/** Handles a Streamable HTTP MCP call from Gemini CLI running in the Sandbox VM. */
	async handleMcp(sessionId: string, body: unknown) {
		return this.mcpSessions.handle(sessionId, body);
	}

	/**
	 * Queues an answer. A forward waits a moment: if its sender comments right
	 * after it, the comment is what gets answered (once, even if the comment
	 * @mentions the bot too).
	 */
	async start(message: DiscordMessage, botRoleId: string | null, followUp = false, forward = false, ambient = false): Promise<void> {
		if (await this.ctx.storage.get<State>("state")) return;
		await this.ctx.storage.put({ state: "queued" satisfies State, message, botRoleId, followUp, forward, ambient });
		await channelMemory(this.env, message.channel_id)
			.queueAnswer(message.author.id, message.id)
			.catch((error) => console.error("couldn't queue the answer", error));
		await this.ctx.storage.setAlarm(Date.now() + (forward ? FORWARD_COMMENT_WAIT_MS : 0));
	}

	async alarm(): Promise<void> {
		const state = await this.ctx.storage.get<State>("state");
		if (state === "done") {
			// A day later, forget the message entirely.
			await this.ctx.storage.deleteAll();
			return;
		}
		const message = await this.ctx.storage.get<DiscordMessage>("message");
		if (!message) return this.settle();
		const botRoleId = (await this.ctx.storage.get<string | null>("botRoleId")) ?? null;
		const followUp = (await this.ctx.storage.get<boolean>("followUp")) ?? false;
		const ambient = (await this.ctx.storage.get<boolean>("ambient")) ?? false;
		const forward = (await this.ctx.storage.get<boolean>("forward")) ?? false;
		const memory = channelMemory(this.env, message.channel_id);
		const author = message.author.id;

		if (forward && !(await this.ctx.storage.get<boolean>("commentChecked"))) {
			await this.ctx.storage.put("commentChecked", true);
			const after = await getMessagesAfter(this.env.DISCORD_BOT_TOKEN, message.channel_id, message.id, 5).catch(() => []);
			const comment = after
				.filter((m) => m.author.id === author && sentAt(m.id) - sentAt(message.id) < FORWARD_COMMENT_WITHIN_MS)
				.sort((a, b) => sentAt(a.id) - sentAt(b.id))[0];
			// The comment is answered instead (its own responder, so never twice), with the forward as context.
			if (comment) {
				await this.settle();
				await memory.answerDone(author, message.id).catch((error) => console.error("couldn't finish the queued answer", error));
				await responder(this.env, comment.id).start({ ...comment, guild_id: comment.guild_id ?? message.guild_id, member: comment.member ?? message.member }, botRoleId);
				return;
			}
		}

		// Their earlier message here comes first; check again shortly.
		if (await memory.answerAhead(author, message.id).catch(() => false)) {
			await this.ctx.storage.setAlarm(Date.now() + WAIT_STEP_MS);
			return;
		}

		// Done before answering: a failed alarm is retried, and nobody wants two answers.
		await this.settle();
		let repliedAt: number | undefined;
		try {
			const botId = await fetchBotId(this.env.DISCORD_BOT_TOKEN);
			if (isNudge(message, botId, botRoleId) && (await memory.lastReplyTo(author)) > sentAt(message.id)) {
				console.log("nudge already answered", { messageId: message.id, channel: message.channel_id });
			} else {
				const answerIds = await answerMention(message, botRoleId, this.env, {
					followUp,
					ambient,
					mcp: {
						url: `${this.env.PUBLIC_URL}/internal/mcp/responder/${encodeURIComponent(message.id)}`,
						register: (sessionId, tools) => this.mcpSessions.register(sessionId, tools),
						unregister: (sessionId) => this.mcpSessions.unregister(sessionId),
					},
				});
				if (answerIds.length) repliedAt = sentAt(answerIds[0]);
			}
		} catch (error) {
			console.error("answering failed", error);
		} finally {
			await memory.answerDone(author, message.id, repliedAt).catch((error) => console.error("couldn't finish the queued answer", error));
		}
	}

	private async settle(): Promise<void> {
		await this.ctx.storage.put("state", "done" satisfies State);
		await this.ctx.storage.delete(["message", "botRoleId", "followUp", "forward", "ambient", "commentChecked"]);
		await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
	}
}
