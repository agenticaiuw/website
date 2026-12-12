import { DurableObject } from "cloudflare:workers";
import {
	type DiscordChannel,
	PERMISSIONS,
	channelPermissions,
	fetchActiveThreads,
	fetchArchivedThreads,
	fetchBotId,
	fetchGuildChannels,
	fetchGuildMember,
	fetchGuildRoles,
	getChannelMessages,
	sentAt,
} from "./discord.ts";
import { type HubDiscordChannelPayload, pushDiscordSyncToHub, serializeDiscordMessage } from "./hub.ts";

export function activity(env: Env) {
	// The generated Env type can't see the class behind a same-Worker binding.
	const namespace = env.ACTIVITY as DurableObjectNamespace<Activity>;
	return namespace.get(namespace.idFromName("default"));
}

/** How far back the one-time history scan goes. */
const BACKFILL_DAYS = 30;
const PAGES_PER_STEP = 10;
const KEEP_DAYS = 400;
/** Text and announcement channels. */
const COUNTED_TYPES = new Set([0, 5]);
/** Channels/threads whose messages are archived into The Hub. */
const ARCHIVE_MESSAGE_TYPES = new Set([0, 2, 5, 10, 11, 12]);
const THREAD_PARENT_TYPES = new Set([0, 5, 15]);
const ARCHIVE_PAGES_PER_STEP = 6;

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export interface MemberActivity {
	userId: string;
	name: string;
	lastAt: number;
	week: number;
	month: number;
	/** Messages per channel over 30 days, most first. */
	channels: Array<{ channelId: string; count: number }>;
}

/**
 * Who talks how much, where. Messages are counted as they arrive, and the
 * last 30 days of history are scanned once (in small alarm steps) to start
 * with; the scan stops where live counting began, so nothing counts twice.
 */
export class Activity extends DurableObject<Env> {
	private sql: SqlStorage;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.sql = ctx.storage.sql;
		this.sql.exec(`CREATE TABLE IF NOT EXISTS counts (
			user_id TEXT NOT NULL, day TEXT NOT NULL, channel_id TEXT NOT NULL, n INTEGER NOT NULL,
			PRIMARY KEY (user_id, day, channel_id)
		)`);
		this.sql.exec("CREATE TABLE IF NOT EXISTS people (user_id TEXT PRIMARY KEY, name TEXT NOT NULL, last_at INTEGER NOT NULL)");
		this.sql.exec("CREATE TABLE IF NOT EXISTS scan (channel_id TEXT PRIMARY KEY, before TEXT, done INTEGER NOT NULL DEFAULT 0)");
		this.sql.exec("CREATE TABLE IF NOT EXISTS archive_scan (channel_id TEXT PRIMARY KEY, before TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0)");
		this.sql.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
	}

	private meta(key: string): string | undefined {
		return this.sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = ?", key).toArray()[0]?.value;
	}

	private setMeta(key: string, value: string | number): void {
		this.sql.exec("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, String(value));
	}

	private count(userId: string, name: string, channelId: string, at: number): void {
		this.sql.exec(
			"INSERT INTO counts (user_id, day, channel_id, n) VALUES (?, ?, ?, 1) ON CONFLICT(user_id, day, channel_id) DO UPDATE SET n = n + 1",
			userId,
			day(at),
			channelId,
		);
		this.sql.exec(
			`INSERT INTO people (user_id, name, last_at) VALUES (?, ?, ?)
			ON CONFLICT(user_id) DO UPDATE SET name = CASE WHEN excluded.last_at >= last_at THEN excluded.name ELSE name END,
				last_at = MAX(last_at, excluded.last_at)`,
			userId,
			name,
			at,
		);
	}

	/** A message just arrived. */
	async record(userId: string, name: string, channelId: string, at: number): Promise<void> {
		if (!this.meta("live_since")) this.setMeta("live_since", at);
		this.count(userId, name, channelId, at);
	}

	/** Starts the one-time history scan if it hasn't run (called by the cron). */
	async ensureScanned(): Promise<void> {
		if (this.meta("scan_started")) return;
		const token = this.env.DISCORD_BOT_TOKEN;
		const guildId = this.env.CLUB_GUILD_ID;
		const botId = await fetchBotId(token);
		const [channels, roles, me] = await Promise.all([fetchGuildChannels(token, guildId), fetchGuildRoles(token, guildId), fetchGuildMember(token, guildId, botId)]);
		const readable = channels.filter((c: DiscordChannel) => {
			const p = channelPermissions(guildId, botId, me.roles, roles, c);
			return COUNTED_TYPES.has(c.type) && (p & PERMISSIONS.VIEW_CHANNEL) !== 0n && (p & PERMISSIONS.READ_MESSAGE_HISTORY) !== 0n;
		});
		const now = Date.now();
		if (!this.meta("live_since")) this.setMeta("live_since", now);
		// Scan backwards from where live counting began.
		const start = String((BigInt(Number(this.meta("live_since")) - 1420070400000) << 22n));
		for (const channel of readable) this.sql.exec("INSERT OR IGNORE INTO scan (channel_id, before, done) VALUES (?, ?, 0)", channel.id, start);
		this.setMeta("scan_started", now);
		await this.ctx.storage.setAlarm(now);
		console.log("activity scan started", { channels: readable.length });
	}

	/** Starts the one-time full server archive into The Hub if not yet started (or refreshes channels periodically). */
	async ensureArchiveStarted(): Promise<void> {
		if (!this.env.HUB_TOKEN) return;
		const lastRun = Number(this.meta("archive_started") ?? "0");
		if (!lastRun) {
			await this.startFullArchive(false);
			return;
		}
		// Refresh channel list & catch any new channels/threads every 6 hours.
		const lastRefresh = Number(this.meta("archive_refreshed") ?? String(lastRun));
		if (Date.now() - lastRefresh > 6 * 3_600_000) {
			await this.startFullArchive(false);
		}
	}

	/** Queues every readable channel and active/archived thread for full history backfill into The Hub. */
	async startFullArchive(force = false): Promise<{ ok: true; channels: number; queued: number; pushed: number }> {
		const token = this.env.DISCORD_BOT_TOKEN;
		const guildId = this.env.CLUB_GUILD_ID;
		const botId = await fetchBotId(token);
		const [channels, roles, me, activeThreads] = await Promise.all([
			fetchGuildChannels(token, guildId, true),
			fetchGuildRoles(token, guildId, true),
			fetchGuildMember(token, guildId, botId),
			fetchActiveThreads(token, guildId),
		]);
		const byId = new Map<string, DiscordChannel>();
		for (const c of channels) byId.set(c.id, c);

		const canBotRead = (c: DiscordChannel): boolean => {
			const permSource = (c.type === 10 || c.type === 11 || c.type === 12) && c.parent_id ? (byId.get(c.parent_id) ?? c) : c;
			const p = channelPermissions(guildId, botId, me.roles, roles, permSource);
			return (p & PERMISSIONS.VIEW_CHANNEL) !== 0n && (p & PERMISSIONS.READ_MESSAGE_HISTORY) !== 0n;
		};
		const isPrivate = (c: DiscordChannel): boolean => {
			if (c.type === 12) return true;
			const permSource = (c.type === 10 || c.type === 11) && c.parent_id ? (byId.get(c.parent_id) ?? c) : c;
			return (channelPermissions(guildId, "", [], roles, permSource) & PERMISSIONS.VIEW_CHANNEL) === 0n;
		};

		const archivedThreads: DiscordChannel[] = [];
		const threadParents = channels.filter((c) => THREAD_PARENT_TYPES.has(c.type) && canBotRead(c)).slice(0, 40);
		for (const parent of threadParents) {
			const pub = await fetchArchivedThreads(token, parent.id, "public");
			archivedThreads.push(...pub);
		}

		const combined = new Map<string, DiscordChannel>();
		for (const c of [...channels, ...activeThreads, ...archivedThreads]) {
			if (!ARCHIVE_MESSAGE_TYPES.has(c.type)) continue;
			if (!canBotRead(c)) continue;
			combined.set(c.id, c);
		}

		const hubChannels: HubDiscordChannelPayload[] = [];
		for (const c of combined.values()) {
			const parent = c.parent_id ? byId.get(c.parent_id) : undefined;
			const cat = parent?.type === 4 ? parent : parent?.parent_id ? byId.get(parent.parent_id) : undefined;
			hubChannels.push({
				id: c.id,
				name: c.name || c.id,
				type: c.type,
				parent_id: c.parent_id ?? "",
				category_name: cat?.type === 4 ? (cat.name ?? "") : parent?.name ?? "",
				topic: (c.topic ?? "").slice(0, 500),
				position: c.position ?? 0,
				is_private: isPrivate(c),
			});
			if (force) {
				this.sql.exec("INSERT INTO archive_scan (channel_id, before, done) VALUES (?, '', 0) ON CONFLICT(channel_id) DO UPDATE SET before = '', done = 0", c.id);
			} else {
				this.sql.exec("INSERT OR IGNORE INTO archive_scan (channel_id, before, done) VALUES (?, '', 0)", c.id);
			}
		}

		const now = Date.now();
		if (!this.meta("archive_started") || force) {
			this.setMeta("archive_started", now);
			this.setMeta("archive_finished", "");
			if (force) this.setMeta("archive_pushed", 0);
		}
		this.setMeta("archive_refreshed", now);
		const queued = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM archive_scan WHERE done = 0").one().n;
		await pushDiscordSyncToHub(this.env, {
			channels: hubChannels,
			archiveStatus: queued > 0 ? `Backfilling ${queued} of ${hubChannels.length} channels…` : `Synced ${hubChannels.length} channels`,
		});
		if (queued > 0) await this.ctx.storage.setAlarm(now + 200);
		return { ok: true, channels: hubChannels.length, queued, pushed: Number(this.meta("archive_pushed") ?? "0") };
	}

	async archiveStatus(): Promise<{ started: number | null; finished: number | null; channelsTotal: number; channelsDone: number; messagesPushed: number }> {
		const total = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM archive_scan").one().n;
		const done = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM archive_scan WHERE done = 1").one().n;
		const started = Number(this.meta("archive_started") ?? "0") || null;
		const finished = Number(this.meta("archive_finished") ?? "0") || null;
		return { started, finished, channelsTotal: total, channelsDone: done, messagesPushed: Number(this.meta("archive_pushed") ?? "0") };
	}

	async alarm(): Promise<void> {
		const token = this.env.DISCORD_BOT_TOKEN;
		const oldest = Date.now() - BACKFILL_DAYS * 86_400_000;
		let pages = 0;
		for (const row of this.sql.exec<{ channel_id: string; before: string }>("SELECT channel_id, before FROM scan WHERE done = 0").toArray()) {
			let before = row.before;
			let done = false;
			while (pages < PAGES_PER_STEP && !done) {
				pages++;
				const messages = await getChannelMessages(token, row.channel_id, 100, before).catch(() => []);
				for (const m of messages) {
					const at = sentAt(m.id);
					if (at < oldest) {
						done = true;
						continue;
					}
					if (!m.author.bot) this.count(m.author.id, m.author.global_name || m.author.username, row.channel_id, at);
				}
				if (messages.length < 100) done = true;
				else before = messages[messages.length - 1].id;
			}
			this.sql.exec("UPDATE scan SET before = ?, done = ? WHERE channel_id = ?", before, done ? 1 : 0, row.channel_id);
			if (pages >= PAGES_PER_STEP) break;
		}
		const left = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM scan WHERE done = 0").one().n;
		if (!left && this.meta("scan_started") && !this.meta("scan_finished")) {
			this.setMeta("scan_finished", Date.now());
			this.sql.exec("DELETE FROM counts WHERE day < ?", day(Date.now() - KEEP_DAYS * 86_400_000));
			console.log("activity scan finished");
		}

		// Step through full Discord server history backfill into The Hub.
		let archivePages = 0;
		let pushedNow = 0;
		if (this.env.HUB_TOKEN) {
			for (const row of this.sql.exec<{ channel_id: string; before: string }>("SELECT channel_id, before FROM archive_scan WHERE done = 0").toArray()) {
				let before = row.before || undefined;
				let done = false;
				while (archivePages < ARCHIVE_PAGES_PER_STEP && !done) {
					archivePages++;
					const messages = await getChannelMessages(token, row.channel_id, 100, before).catch(() => null);
					if (messages === null) {
						// Transient error or permission change: stop this tick and retry next alarm.
						archivePages = ARCHIVE_PAGES_PER_STEP;
						break;
					}
					if (messages.length > 0) {
						const payload = messages.map((m) => serializeDiscordMessage(m));
						const res = await pushDiscordSyncToHub(this.env, { messages: payload });
						if (!res.ok) {
							console.error("archive hub push failed", res.error);
							archivePages = ARCHIVE_PAGES_PER_STEP;
							break;
						}
						pushedNow += payload.length;
					}
					if (messages.length < 100) done = true;
					else before = messages[messages.length - 1].id;
				}
				this.sql.exec("UPDATE archive_scan SET before = ?, done = ? WHERE channel_id = ?", before ?? "", done ? 1 : 0, row.channel_id);
				if (archivePages >= ARCHIVE_PAGES_PER_STEP) break;
			}
			if (pushedNow > 0) {
				this.setMeta("archive_pushed", Number(this.meta("archive_pushed") ?? "0") + pushedNow);
			}
		}

		const archiveLeft = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM archive_scan WHERE done = 0").one().n;
		const archiveTotal = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM archive_scan").one().n;
		if (archiveLeft === 0 && archiveTotal > 0 && !this.meta("archive_finished")) {
			this.setMeta("archive_finished", Date.now());
			const totalMsgs = Number(this.meta("archive_pushed") ?? "0");
			await pushDiscordSyncToHub(this.env, {
				archiveStatus: `Full backfill complete · ${archiveTotal} channels · ${totalMsgs} messages archived`,
			}).catch(() => {});
			console.log("discord hub archive finished", { channels: archiveTotal, messages: totalMsgs });
		}
		if (left > 0 || archiveLeft > 0) {
			await this.ctx.storage.setAlarm(Date.now() + 1_200);
		}
	}

	/** Activity per person over the last 7 and 30 days, most active first. */
	async summary(): Promise<{ people: MemberActivity[]; countingSince: number | null; scanFinished: boolean }> {
		const now = Date.now();
		const rows = this.sql
			.exec<{ user_id: string; day: string; channel_id: string; n: number }>("SELECT * FROM counts WHERE day >= ?", day(now - 30 * 86_400_000))
			.toArray();
		const people = new Map(this.sql.exec<{ user_id: string; name: string; last_at: number }>("SELECT * FROM people").toArray().map((p) => [p.user_id, p]));
		const byUser = new Map<string, MemberActivity>();
		const weekStart = day(now - 7 * 86_400_000);
		for (const row of rows) {
			const person = people.get(row.user_id);
			const entry = byUser.get(row.user_id) ?? { userId: row.user_id, name: person?.name ?? row.user_id, lastAt: person?.last_at ?? 0, week: 0, month: 0, channels: [] };
			entry.month += row.n;
			if (row.day >= weekStart) entry.week += row.n;
			const channel = entry.channels.find((c) => c.channelId === row.channel_id);
			if (channel) channel.count += row.n;
			else entry.channels.push({ channelId: row.channel_id, count: row.n });
			byUser.set(row.user_id, entry);
		}
		// People seen before, but quiet for 30 days.
		for (const person of people.values()) {
			if (!byUser.has(person.user_id)) byUser.set(person.user_id, { userId: person.user_id, name: person.name, lastAt: person.last_at, week: 0, month: 0, channels: [] });
		}
		for (const entry of byUser.values()) entry.channels.sort((a, b) => b.count - a.count);
		const live = this.meta("live_since");
		return {
			people: [...byUser.values()].sort((a, b) => b.month - a.month || b.lastAt - a.lastAt),
			countingSince: live ? Number(live) - BACKFILL_DAYS * 86_400_000 : null,
			scanFinished: Boolean(this.meta("scan_finished")),
		};
	}

	/** Messages per day over 30 days for one person. */
	async daily(userId: string): Promise<Array<{ day: string; n: number }>> {
		return this.sql
			.exec<{ day: string; n: number }>("SELECT day, SUM(n) AS n FROM counts WHERE user_id = ? AND day >= ? GROUP BY day ORDER BY day", userId, day(Date.now() - 30 * 86_400_000))
			.toArray();
	}
}
