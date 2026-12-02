import { all } from './db.ts';
import type { Env, Member } from '../types.ts';

/** Normalize a Discord username stored on a Hub profile: "@name", "name#1234", "name (Nick)". */
export function normalizeDiscordHandle(s: string): string {
	return s.trim().toLowerCase().replace(/^@/, '').replace(/\s*\(.*\)$/, '').replace(/#\d{1,4}$/, '');
}

/**
 * Look up an active Hub member by Discord's verified user ID or unique username.
 * Never matches on display name / nickname, which any user can change to impersonate someone else.
 */
export async function findMemberByDiscord(
	db: D1Database,
	identity: { id?: string | null; username?: string | null }
): Promise<Member | null> {
	const discordId = (identity.id ?? '').trim();
	const username = normalizeDiscordHandle(identity.username ?? '');
	if (!discordId && !username) return null;

	const rows = await all<Member>(db, `SELECT * FROM members WHERE active = 1 AND discord <> ''`);
	if (discordId && /^\d{15,22}$/.test(discordId)) {
		const byId = rows.find((m) => m.discord.trim() === discordId);
		if (byId) return byId;
	}
	if (username) {
		const byHandle = rows.find((m) => normalizeDiscordHandle(m.discord) === username);
		if (byHandle) return byHandle;
	}
	return null;
}

/**
 * Authenticate a Hub request sent by Badger on behalf of a Discord user.
 * Requires `Authorization: Bearer <BADGER_TOKEN>` plus `X-Badger-Discord-Id` and/or `X-Badger-Discord-Username`.
 */
export async function badgerDiscordMember(
	env: Env,
	request: Request
): Promise<{ isBadger: false } | { isBadger: true; member: Member | null; discordId: string; username: string }> {
	const auth = request.headers.get('Authorization') ?? '';
	if (!env.BADGER_TOKEN || auth !== `Bearer ${env.BADGER_TOKEN}`) return { isBadger: false };
	const discordId = (request.headers.get('X-Badger-Discord-Id') ?? '').trim();
	const username = (request.headers.get('X-Badger-Discord-Username') ?? '').trim();
	if (!discordId && !username) return { isBadger: false };
	const member = await findMemberByDiscord(env.DB, { id: discordId, username });
	return { isBadger: true, member, discordId, username };
}
