// The club's shared inbox. Cloudflare Email Routing hands every email for the domain to the Worker's
// email handler (src/worker.ts), which calls receiveEmail. The raw message and its attachments go to
// R2 (MAIL); D1 keeps what the Inbox page shows. Execs reply from the hub, through the same Gmail
// address every other hub email comes from (Cloudflare Email Sending), with the headers that keep the conversation threaded.
import PostalMime, { type Address, type Attachment } from 'postal-mime';
import { all, first, run } from './db.ts';
import { MAX_RECIPIENTS, sendMail, type SendResult } from './mail.ts';
import type { Env } from '../types.ts';

const MiB = 1024 * 1024;
/** Replies' files together. Cloudflare takes 25 MiB a message, and base64 makes them a third bigger. */
export const REPLY_FILES_LIMIT = 18 * MiB;
/** A body longer than this is cut short here; the raw message in R2 keeps all of it. */
const BODY_LIMIT = 800_000;

export type InboxThread = {
	id: number;
	subject: string;
	status: 'open' | 'done';
	unread: number;
	last_at: string;
	/** The newest message's sender, and a line of its text. */
	who: string;
	preview: string;
	count: number;
	/** Files across its emails, not counting pictures in their bodies. */
	files: number;
};

export type InboxAttachment = { id: number; message_id: number; name: string; media_type: string; size: number; content_id: string; inline: number };

export type InboxMessage = {
	id: number;
	thread_id: number;
	direction: 'in' | 'out';
	message_id: string;
	in_reply_to: string;
	refs: string;
	from_name: string;
	from_email: string;
	reply_to: string;
	to_emails: string;
	cc_emails: string;
	bcc_emails: string;
	subject: string;
	text: string;
	html: string;
	sender: string | null;
	error: string;
	created_at: string;
};

// ---------- reading an email ----------

/** Every <message-id> in a header, without the brackets. A bare id with no brackets counts too. */
export function messageIds(header: string | undefined): string[] {
	if (!header) return [];
	const bracketed = [...header.matchAll(/<([^<>\s]+)>/g)].map((m) => m[1]);
	if (bracketed.length) return bracketed;
	const bare = header.trim();
	return bare && !/\s/.test(bare) ? [bare] : [];
}

/** The subject without its Re:/Fwd: prefixes, for matching a reply to its thread. */
export const baseSubject = (s: string) =>
	s
		.replace(/^\s*((re|fwd?|aw|sv|wg)(\[\d+\])?\s*:\s*)+/i, '')
		.trim()
		.toLowerCase();

const mailboxes = (list: Address[] | Address | undefined) =>
	(Array.isArray(list) ? list : list ? [list] : []).flatMap((a) => (a.group ? a.group : [a])).filter((m) => m.address);

const addresses = (list: Address[] | Address | undefined) => mailboxes(list).map((m) => m.address!.toLowerCase());

const clip = (s: string | undefined) => (s ?? '').slice(0, BODY_LIMIT);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** Readable text from an email's HTML, for one with no text part: the preview line and the quote in a reply. */
export function htmlToText(html: string) {
	return html
		.replace(/<(head|style|script|title)[^>]*>[\s\S]*?<\/\1>/gi, '')
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/(p|h[1-6]|blockquote)>/gi, '\n\n')
		.replace(/<\/(div|li|tr)>/gi, '\n')
		.replace(/<[^>]+>/g, '')
		.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, e: string) =>
			e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? whole)
		)
		.replace(/[ \t]+/g, ' ')
		.replace(/ *\n */g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

const bytesOf = (content: Attachment['content']) =>
	typeof content === 'string' ? new TextEncoder().encode(content) : content instanceof ArrayBuffer ? new Uint8Array(content) : content;

/** Safe to show as a file name, and to put in a header. */
export const cleanName = (name: string) => name.replace(/[\r\n"\\/]/g, '_').trim().slice(0, 200) || 'file';

type Parsed = Awaited<ReturnType<typeof PostalMime.parse>>;

/** The thread this email belongs to: one of the messages it answers, or else an open-ish thread with the same subject and this sender in it. */
async function findThread(db: D1Database, email: Parsed, from: string): Promise<number | null> {
	const refs = [...messageIds(email.inReplyTo), ...messageIds(email.references)].slice(-20);
	if (refs.length) {
		const hit = await first<{ thread_id: number }>(
			db,
			`SELECT thread_id FROM inbox_messages WHERE message_id IN (${refs.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT 1`,
			...refs
		);
		if (hit) return hit.thread_id;
	}
	// Ticket-keyed emails (e.g. Jira "CAIIT-1812 ...") often drop In-Reply-To headers; group by ticket key.
	const subject = baseSubject(email.subject ?? '');
	const ticketMatch = subject.match(/^([a-z]{2,12}-\d+)\b/);
	if (ticketMatch) {
		const prefix = ticketMatch[1];
		const ticketRows = await all<{ id: number; subject: string }>(
			db,
			`SELECT id, subject FROM inbox_threads
			 WHERE merged_into IS NULL AND lower(subject) LIKE ?
			 ORDER BY id ASC LIMIT 25`,
			`%${prefix}%`
		);
		const match = ticketRows.find((r) => baseSubject(r.subject).startsWith(`${prefix} `) || baseSubject(r.subject) === prefix);
		if (match) return match.id;
	}
	// Some mail programs drop the headers. A "Re:" from someone already in a thread from the last 60 days still joins it.
	if (!subject || subject === (email.subject ?? '').trim().toLowerCase()) return null;
	const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
	const rows = await all<{ thread_id: number; subject: string }>(
		db,
		`SELECT m.thread_id, t.subject FROM inbox_messages m JOIN inbox_threads t ON t.id = m.thread_id
		 WHERE t.merged_into IS NULL AND t.last_at > ? AND (lower(m.from_email) = ? OR replace(',' || lower(m.to_emails) || ',' || lower(m.cc_emails) || ',', ' ', '') LIKE '%,' || ? || ',%')
		 ORDER BY m.id DESC LIMIT 50`,
		since,
		from,
		from
	);
	return rows.find((r) => baseSubject(r.subject) === subject)?.thread_id ?? null;
}

/**
 * Keeps one incoming email: the raw message in R2, its parts in D1, in the thread it answers or a new one.
 * The same Message-ID twice (a retry) is kept once. Returns the thread.
 */
export async function receiveEmail(env: Pick<Env, 'DB' | 'MAIL'>, raw: ArrayBuffer, envelopeFrom = ''): Promise<number> {
	const email = await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer' });
	const messageId = messageIds(email.messageId)[0] ?? '';
	if (messageId) {
		const seen = await first<{ thread_id: number }>(env.DB, "SELECT thread_id FROM inbox_messages WHERE message_id = ? AND direction = 'in'", messageId);
		if (seen) return seen.thread_id;
	}
	const sender = mailboxes(email.from)[0];
	const fromEmail = (sender?.address ?? envelopeFrom).toLowerCase();
	const subject = (email.subject ?? '').trim().slice(0, 500) || '(no subject)';

	const rawKey = `raw/${crypto.randomUUID()}.eml`;
	await env.MAIL.put(rawKey, raw, { httpMetadata: { contentType: 'message/rfc822' } });

	// A mailbox import or a delayed delivery can bring in the original after its reply.
	const child = messageId ? await first<{thread_id:number; created_at:string}>(env.DB,
		'SELECT thread_id,created_at FROM inbox_messages WHERE in_reply_to=? ORDER BY created_at,id LIMIT 1', messageId) : null;
	let threadId = child?.thread_id ?? await findThread(env.DB, email, fromEmail);
	const received = Date.now();
	const sent = Date.parse(email.date ?? '');
	const timestamp = new Date(child ? Math.min(Number.isFinite(sent) ? sent : received, Date.parse(child.created_at) - 1) : received).toISOString();
	if (threadId === null) {
		const row = await first<{ id: number }>(env.DB, 'INSERT INTO inbox_threads (subject) VALUES (?) RETURNING id', subject);
		threadId = row!.id;
	}
	const msg = await first<{ id: number }>(
		env.DB,
		`INSERT INTO inbox_messages (thread_id, direction, message_id, in_reply_to, refs, from_name, from_email, reply_to, to_emails, cc_emails, subject, text, html, raw_key, created_at)
		 VALUES (?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
		threadId,
		messageId,
		messageIds(email.inReplyTo)[0] ?? '',
		messageIds(email.references).slice(-20).join(' '),
		(sender?.name ?? '').slice(0, 200),
		fromEmail,
		addresses(email.replyTo).join(', '),
		addresses(email.to).join(', '),
		addresses(email.cc).join(', '),
		subject,
		clip(email.text?.trim() ? email.text : htmlToText(email.html ?? '')),
		clip(email.html),
		rawKey, timestamp
	);

	const files = email.attachments.filter((a) => bytesOf(a.content).byteLength > 0);
	const keys = files.map(() => `att/${crypto.randomUUID()}`);
	await Promise.all(files.map((a, i) => env.MAIL.put(keys[i], bytesOf(a.content), { httpMetadata: { contentType: a.mimeType || 'application/octet-stream' } })));
	if (files.length)
		await env.DB.batch(
			files.map((a, i) =>
				env.DB.prepare('INSERT INTO inbox_attachments (message_id, key, name, media_type, size, content_id, inline) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(
					msg!.id,
					keys[i],
					cleanName(a.filename ?? (a.mimeType.startsWith('image/') ? 'image' : 'file')),
					a.mimeType || 'application/octet-stream',
					bytesOf(a.content).byteLength,
					(a.contentId ?? '').replace(/^<|>$/g, ''),
					a.contentId && (a.related || a.disposition === 'inline') ? 1 : 0
				)
			)
		);
	if (!child) await run(env.DB, "UPDATE inbox_threads SET status = 'open', unread = 1, last_at = max(last_at, ?) WHERE id = ?", timestamp, threadId);
	return threadId;
}

// ---------- the Inbox page ----------

export async function threadList(db: D1Database, status: 'open' | 'done', query = '') {
	const q = query.trim();
	const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : '';
	const where = q
		? `t.merged_into IS NULL AND (
			t.subject LIKE ?1 ESCAPE '\\'
			OR EXISTS (
				SELECT 1 FROM inbox_messages m
				WHERE m.thread_id = t.id
				  AND (m.subject LIKE ?1 ESCAPE '\\' OR m.from_name LIKE ?1 ESCAPE '\\' OR m.from_email LIKE ?1 ESCAPE '\\' OR m.to_emails LIKE ?1 ESCAPE '\\' OR m.cc_emails LIKE ?1 ESCAPE '\\' OR m.text LIKE ?1 ESCAPE '\\')
			)
		)`
		: 't.status = ?1 AND t.merged_into IS NULL';
	const rows = await all<InboxThread>(
		db,
		`SELECT t.id, t.subject, t.status, t.unread, t.last_at,
			COALESCE(
				(SELECT CASE
					WHEN m.direction = 'out' THEN COALESCE(mb.name, 'Someone') ||
						CASE
							WHEN lower(ltrim(m.subject)) LIKE 'fwd:%' OR lower(ltrim(m.subject)) LIKE 'fw:%' THEN ' forwarded'
							WHEN m.in_reply_to != '' OR EXISTS (SELECT 1 FROM inbox_messages prev WHERE prev.thread_id = t.id AND (prev.created_at < m.created_at OR (prev.created_at = m.created_at AND prev.id < m.id))) THEN ' replied'
							ELSE ' sent'
						END
					ELSE COALESCE(NULLIF(m.from_name, ''), m.from_email)
				END
				 FROM inbox_messages m LEFT JOIN members mb ON mb.id = m.sent_by WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1),
				(SELECT COALESCE(mb.name, 'Someone') || ' scheduled'
				 FROM inbox_scheduled s LEFT JOIN members mb ON mb.id = s.created_by WHERE s.thread_id = t.id ORDER BY s.send_at, s.id LIMIT 1),
				'Draft'
			) AS who,
			COALESCE(
				(SELECT substr(m.text, 1, 1500) FROM inbox_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1),
				(SELECT substr(s.text, 1, 1500) FROM inbox_scheduled s WHERE s.thread_id = t.id ORDER BY s.send_at, s.id LIMIT 1),
				''
			) AS preview,
			(SELECT COUNT(*) FROM inbox_messages m WHERE m.thread_id = t.id) AS count,
			(SELECT COUNT(*) FROM inbox_attachments a JOIN inbox_messages m ON m.id = a.message_id WHERE m.thread_id = t.id AND a.inline = 0) AS files
		 FROM inbox_threads t WHERE ${where} ORDER BY t.last_at DESC, t.id DESC LIMIT 1000`,
		q ? like : status
	);
	// The preview shows what they wrote, not the earlier emails quoted under it.
	return rows.map((t) => ({ ...t, preview: splitQuote(t.preview ?? '').text.replace(/\s+/g, ' ').trim().slice(0, 300) }));
}

/** The Sent folder: manual emails sent from the club's address (and optionally automatic Hub emails), newest first. Sign-in codes stay out. */
export type SentEmail = { id: number; to_email: string; subject: string; kind: string; status: string; error: string; created_at: string; thread_id: number | null };
export const sentList = (db: D1Database, query = '', includeAuto = false) => {
	const q = query.trim();
	const kindWhere = includeAuto ? "e.kind != 'login'" : "e.kind = 'inbox'";
	const threadSub = `CASE WHEN e.kind = 'inbox' THEN (
		SELECT COALESCE(t.merged_into, m.thread_id)
		FROM inbox_messages m
		JOIN inbox_threads t ON t.id = m.thread_id
		WHERE m.direction = 'out' AND m.subject = e.subject
		ORDER BY abs(julianday(m.created_at) - julianday(e.created_at)) ASC, m.id DESC
		LIMIT 1
	) ELSE NULL END AS thread_id`;
	if (!q) {
		return all<SentEmail>(
			db,
			`SELECT e.id, e.to_email, e.subject, e.kind, e.status, e.error, e.created_at, ${threadSub}
			 FROM email_log e
			 WHERE ${kindWhere}
			 ORDER BY e.id DESC
			 LIMIT 150`
		);
	}
	const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
	return all<SentEmail>(
		db,
		`SELECT e.id, e.to_email, e.subject, e.kind, e.status, e.error, e.created_at, ${threadSub}
		 FROM email_log e
		 WHERE ${kindWhere} AND (e.to_email LIKE ?1 ESCAPE '\\' OR e.subject LIKE ?1 ESCAPE '\\' OR e.kind LIKE ?1 ESCAPE '\\')
		 ORDER BY e.id DESC
		 LIMIT 150`,
		like
	);
};

/** True for a forward, whose quoted email is the point of it and stays unfolded. */
export const isForward = (subject: string) => /^\s*(fwd?|fw)\s*:/i.test(subject);

/**
 * An email's own words, and apart from them the earlier emails it quotes underneath ("On … wrote:",
 * Outlook's "From: … Sent: …" block, or trailing "> " lines), which the Inbox folds behind "•••" the
 * way Gmail and Outlook do. A forward, or an email that is all quote, keeps everything as its text.
 */
export function splitQuote(text: string): { text: string; quote: string } {
	const lines = text.split('\n');
	const at = (i: number) => lines[i]?.trim() ?? '';
	for (let i = 0; i < lines.length; i++) {
		const l = at(i);
		if (/forwarded message/i.test(l)) break;
		const wrote = /^On\b.{0,250}\bwrote:$/i.test(l) || (/^On\b/.test(l) && l.length < 250 && /\bwrote:$/i.test(at(i + 1)));
		const outlook =
			/^-{2,}\s*Original Message\s*-{2,}$/i.test(l) ||
			(/^_{8,}$/.test(l) && /^From:\s/i.test(at(i + 1))) ||
			(/^From:\s/i.test(l) && at(i - 1) === '' && [1, 2, 3, 4].some((k) => /^(Sent|Date):\s/i.test(at(i + k))));
		// Only a last block of "> " lines; answers written between quoted lines stay whole.
		const cited = l.startsWith('>') && lines.slice(i).every((x) => !x.trim() || x.trim().startsWith('>')) && !lines.slice(0, i).some((x) => x.trim().startsWith('>'));
		if (!wrote && !outlook && !cited) continue;
		const head = lines.slice(0, i).join('\n').trim();
		return head ? { text: head, quote: lines.slice(i).join('\n').trim() } : { text, quote: '' };
	}
	return { text, quote: '' };
}

export const unreadCount = async (db: D1Database) =>
	(await first<{ n: number }>(db, "SELECT COUNT(*) AS n FROM inbox_threads WHERE unread = 1 AND status = 'open'"))?.n ?? 0;

export const threadById = (db: D1Database, id: number) =>
	first<{ id: number; subject: string; status: 'open' | 'done'; unread: number; last_at: string }>(db, 'SELECT * FROM inbox_threads WHERE id = (SELECT coalesce(merged_into,id) FROM inbox_threads WHERE id=?)', id);

export async function threadMessages(db: D1Database, threadId: number) {
	const [messages, files] = await Promise.all([
		all<InboxMessage>(
			db,
			'SELECT m.*, mb.name AS sender FROM inbox_messages m LEFT JOIN members mb ON mb.id = m.sent_by WHERE m.thread_id = ? ORDER BY m.created_at, m.id',
			threadId
		),
		all<InboxAttachment>(
			db,
			'SELECT a.id, a.message_id, a.name, a.media_type, a.size, a.content_id, a.inline FROM inbox_attachments a JOIN inbox_messages m ON m.id = a.message_id WHERE m.thread_id = ? ORDER BY a.id',
			threadId
		)
	]);
	return messages.map((m) => ({ ...m, files: files.filter((f) => f.message_id === m.id) }));
}

export const attachmentById = (db: D1Database, id: number) =>
	first<InboxAttachment & { key: string; thread_id: number }>(
		db,
		'SELECT a.*, m.thread_id FROM inbox_attachments a JOIN inbox_messages m ON m.id = a.message_id WHERE a.id = ?',
		id
	);

/**
 * An email's HTML, ready for a sandboxed frame: no scripts or forms, links open in a new tab, and
 * the images it carries (cid:) point at their attachments. Pictures from the web still load.
 */
export function frameHtml(html: string, files: Pick<InboxAttachment, 'id' | 'content_id'>[]) {
	const byCid = new Map(files.filter((f) => f.content_id).map((f) => [f.content_id.toLowerCase(), f.id]));
	const body = html.replace(/cid:([^"'\s)>]+)/gi, (whole, cid: string) => {
		const id = byCid.get(decodeURIComponent(cid).toLowerCase());
		return id ? `/email/file/${id}` : whole;
	});
	const csp = "default-src 'none'; img-src 'self' https: http: data:; style-src 'unsafe-inline' https:; font-src https: data:";
	// Standards mode, as Gmail and Outlook show email; dark from the first paint (the page turns the email's own colors dark once it loads).
	return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>:root{color-scheme:dark;background:#1c1916;color:#f6f1e6}body{margin:0;padding:12px 14px;font-family:system-ui,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>${body}`;
}

// ---------- replying ----------

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/** A list of addresses typed into a field, or null if one isn't an address. */
export function addressList(input: string): string[] | null {
	const parts = input
		.split(/[,;\s]+/)
		.map((s) => s.trim().replace(/^.*<([^>]+)>$/, '$1').toLowerCase())
		.filter(Boolean);
	if (parts.some((p) => !EMAIL_RE.test(p))) return null;
	return [...new Set(parts)].slice(0, 30);
}

/** Group 1 (smallest): all active official club members. */
export async function activeMemberEmails(db: D1Database, excludeEmail = ''): Promise<string[]> {
	const exclude = excludeEmail.trim().toLowerCase();
	const rows = await all<{ email: string }>(
		db,
		`SELECT DISTINCT lower(trim(email)) AS email
		 FROM members
		 WHERE active = 1 AND trim(email) != ''
		 ORDER BY email`
	);
	return rows.map((r) => r.email).filter((e) => e && e !== exclude && EMAIL_RE.test(e));
}

/**
 * Group 2 (middle, strict superset of Official members): all active official club members
 * plus newsletter signups excluding ForwardFest-only signups (who are mostly non-students).
 */
export async function studentAudienceEmails(db: D1Database, excludeEmail = ''): Promise<string[]> {
	const exclude = excludeEmail.trim().toLowerCase();
	const [members, nl] = await Promise.all([
		activeMemberEmails(db, exclude),
		all<{ email: string }>(
			db,
			`SELECT DISTINCT lower(trim(email)) AS email
			 FROM newsletter
			 WHERE trim(email) != ''
			   AND NOT (lower(sources) LIKE '%forward%' AND lower(sources) NOT LIKE '%;%')
			 ORDER BY email`
		).catch(() => [] as { email: string }[])
	]);
	const allSet = new Set<string>(members);
	for (const r of nl) {
		if (r.email && r.email !== exclude && EMAIL_RE.test(r.email)) allSet.add(r.email);
	}
	return [...allSet].sort();
}

/** Who a reply goes to by default: the newest outside sender (their Reply-To if they set one), with everyone else on it copied. */
export function replyTargets(messages: Pick<InboxMessage, 'direction' | 'from_email' | 'reply_to' | 'to_emails' | 'cc_emails'>[], ourDomain: string) {
	const ours = (e: string) => e.endsWith(`@${ourDomain}`);
	const last = [...messages].reverse().find((m) => m.direction === 'in') ?? messages[messages.length - 1];
	if (!last) return { to: '', cc: '' };
	const to = last.direction === 'in' ? (last.reply_to || last.from_email).split(', ').filter(Boolean) : last.to_emails.split(', ').filter(Boolean);
	const cc = [...last.to_emails.split(', '), ...last.cc_emails.split(', ')].filter((e) => e && !ours(e) && !to.includes(e));
	return { to: to.join(', '), cc: [...new Set(cc)].join(', ') };
}

const toBase64 = (bytes: ArrayBuffer) => {
	const u8 = new Uint8Array(bytes);
	let s = '';
	for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
	return btoa(s);
};

export type InlineImageInput = { cid: string; name: string; type: string; bytes: ArrayBuffer };

/** What sendMessage sends: a reply to one email in the thread, that email forwarded, or a new email starting a thread. */
export type SendInput = {
	mode: 'reply' | 'forward' | 'new';
	/** The email answered or forwarded; null for a new email, or the newest one if it's gone. */
	of: number | null;
	to: string[];
	cc: string[];
	bcc: string[];
	text: string;
	/** Optional pre-rendered rich HTML from the WYSIWYG composer (sanitized server-side). */
	html?: string;
	files: { name: string; type: string; bytes: ArrayBuffer }[];
	/** Optional images embedded directly in the email body via `![alt](cid:<cid>)` or `<img src="cid:...">`. */
	inlineImages?: InlineImageInput[];
};

/** True if the To/Cc/Bcc lists have at least one destination and fit within Cloudflare's per-email visible limit. */
export function recipientsOk(to: string[], cc: string[], bcc: string[]) {
	if (!to.length && !bcc.length) return false;
	const visible = to.length + cc.length;
	return bcc.length ? visible < MAX_RECIPIENTS : visible <= MAX_RECIPIENTS;
}

/** Every file picked in a form, any kind, together under the limit; null if they're too big. */
export async function pickedFiles(value: unknown, budget = REPLY_FILES_LIMIT) {
	const values = (Array.isArray(value) ? value : value === undefined ? [] : [value]).filter((f): f is File => f instanceof File && f.size > 0);
	if (values.reduce((n, f) => n + f.size, 0) > budget) return null;
	return Promise.all(values.map(async (f) => ({ name: f.name || 'file', type: f.type || 'application/octet-stream', bytes: await f.arrayBuffer() })));
}

/** Inline images uploaded alongside their cid tokens; must be image/* and fit within budget. */
export async function pickedInlineImages(fileVal: unknown, cidVal: unknown, budget = REPLY_FILES_LIMIT): Promise<InlineImageInput[] | null> {
	const rawFiles = (Array.isArray(fileVal) ? fileVal : fileVal === undefined ? [] : [fileVal]).filter((f): f is File => f instanceof File && f.size > 0);
	const rawCids = (Array.isArray(cidVal) ? cidVal : cidVal === undefined ? [] : [cidVal]).map((v) => String(v ?? '').trim());
	if (rawFiles.reduce((n, f) => n + f.size, 0) > budget) return null;
	const out: InlineImageInput[] = [];
	const used = new Set<string>();
	for (let i = 0; i < rawFiles.length; i++) {
		const f = rawFiles[i];
		if (f.type && !f.type.startsWith('image/')) continue;
		const baseCid = (rawCids[i] || `img-${i + 1}`).replace(/[^a-zA-Z0-9._@-]/g, '').slice(0, 80) || `img-${i + 1}`;
		let cid = baseCid;
		let n = 2;
		while (used.has(cid)) cid = `${baseCid}-${n++}`;
		used.add(cid);
		out.push({ cid, name: f.name || `image-${i + 1}.png`, type: f.type || 'image/png', bytes: await f.arrayBuffer() });
	}
	return out;
}

const INLINE_IMG_RE = /!\[([^\]]*)\]\(cid:([a-zA-Z0-9._@-]+)\)/g;
const SAFE_LINK_RE = /^https?:\/\/[^\s<>"')]+$|^mailto:[^\s<>"')]+$/i;
const ALLOWED_HTML_TAGS = new Set(['p', 'div', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'hr', 'a', 'img', 'span']);

/** Strict allowlist sanitizer for WYSIWYG composer HTML before sending or storing. */
export function sanitizeComposedHtml(rawHtml: string, allowedCids: Set<string>): string {
	let s = rawHtml
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<(script|style|iframe|object|embed|form|svg|math)[^>]*>[\s\S]*?<\/\1>/gi, '');
	s = s.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (full, tagName: string, attrs: string) => {
		const tag = tagName.toLowerCase();
		if (!ALLOWED_HTML_TAGS.has(tag)) return '';
		const closing = full.startsWith('</');
		if (closing) return tag === 'br' || tag === 'hr' || tag === 'img' ? '' : `</${tag}>`;
		if (tag === 'br') return '<br>';
		if (tag === 'hr') return '<hr style="border:0;border-top:1px solid #ddd;margin:14px 0">';
		if (tag === 'a') {
			const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
			const href = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim();
			if (!SAFE_LINK_RE.test(href)) return '<span>';
			return `<a href="${escape(href)}" style="color:#d1121b;text-decoration:underline">`;
		}
		if (tag === 'img') {
			const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
			const src = (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim();
			const cid = src.startsWith('cid:') ? src.slice(4) : '';
			if (!cid || !allowedCids.has(cid)) return '';
			const altMatch = attrs.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
			const alt = altMatch?.[1] ?? altMatch?.[2] ?? 'Image';
			return `<img src="cid:${escape(cid)}" alt="${escape(alt)}" style="max-width:100%;height:auto;border-radius:8px;display:block;margin:10px 0" />`;
		}
		if (tag === 'ul' || tag === 'ol') return `<${tag} style="margin:8px 0;padding-left:22px">`;
		if (tag === 'blockquote') return '<blockquote style="margin:8px 0;padding-left:12px;border-left:3px solid #ccc;color:#555">';
		return `<${tag}>`;
	});
	return s.trim();
}

/** Formats escaped inline markdown (**bold**, *italic*, [label](url)) into clean email HTML. */
function formatInlineHtml(raw: string): string {
	const tokens: string[] = [];
	const stash = (html: string) => {
		const idx = tokens.push(html) - 1;
		return `\u0000T${idx}\u0000`;
	};
	let s = raw.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (full, label: string, url: string) => {
		if (!SAFE_LINK_RE.test(url)) return full;
		return stash(`<a href="${escape(url)}" style="color:#d1121b;text-decoration:underline">${escape(label)}</a>`);
	});
	s = escape(s);
	s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
	s = s.replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
	s = s.replace(/\n/g, '<br>');
	return s.replace(/\u0000T(\d+)\u0000/g, (_, i: string) => tokens[Number(i)] ?? '');
}

/** Builds clean HTML + plain-text bodies, substituting `![alt](cid:...)` tokens and basic formatting (**bold**, *italic*, links, bullets). */
export function renderComposedBody(text: string, inlineImages: Pick<InlineImageInput, 'cid' | 'name'>[] = []) {
	const byCid = new Map(inlineImages.map((img) => [img.cid, img]));
	const referenced = new Set<string>();
	let hasRichHtml = inlineImages.length > 0;

	const renderSegment = (seg: string) => {
		let html = '';
		let last = 0;
		for (const m of seg.matchAll(INLINE_IMG_RE)) {
			const idx = m.index ?? 0;
			const before = seg.slice(last, idx);
			if (before) html += formatInlineHtml(before);
			const alt = m[1] || byCid.get(m[2])?.name || 'Image';
			const cid = m[2];
			if (byCid.has(cid)) {
				referenced.add(cid);
				html += `<img src="cid:${escape(cid)}" alt="${escape(alt)}" style="max-width:100%;height:auto;border-radius:8px;display:block;margin:10px 0" />`;
			} else {
				html += formatInlineHtml(m[0]);
			}
			last = idx + m[0].length;
		}
		const rest = seg.slice(last);
		if (rest) html += formatInlineHtml(rest);
		return html;
	};

	let bodyHtml = text
		.split(/\n{2,}/)
		.filter((p) => p.trim())
		.map((p) => {
			const lines = p.split('\n').filter((l) => l.trim());
			if (lines.length > 0 && lines.every((l) => /^[-*]\s+/.test(l.trim()))) {
				hasRichHtml = true;
				const items = lines.map((l) => `<li>${renderSegment(l.trim().replace(/^[-*]\s+/, ''))}</li>`).join('');
				return `<ul style="margin:8px 0;padding-left:20px">${items}</ul>`;
			}
			return `<p>${renderSegment(p)}</p>`;
		})
		.join('');
	if (/<strong>|<em>|<a href=/.test(bodyHtml)) hasRichHtml = true;
	for (const img of inlineImages) {
		if (!referenced.has(img.cid)) {
			bodyHtml += `<p><img src="cid:${escape(img.cid)}" alt="${escape(img.name)}" style="max-width:100%;height:auto;border-radius:8px;display:block;margin:10px 0" /></p>`;
		}
	}
	const plainText = text
		.replace(INLINE_IMG_RE, (_, alt: string, cid: string) => (byCid.has(cid) ? `[Image: ${alt || byCid.get(cid)!.name}]` : _))
		.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)')
		.replace(/\*\*([^*\n]+?)\*\*/g, '$1')
		.replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\*)/g, '$1$2');
	return { bodyHtml, plainText, hasRichHtml };
}

const list = (s: string) => s.split(', ').filter(Boolean);

/** Who wrote an email, the way a quote names them. */
const author = (env: Env, m: InboxMessage) =>
	m.direction === 'in' ? (m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email) : `${env.MAIL_FROM_NAME} <${env.MAIL_FROM}>`;

/**
 * Sends a new email, reply or forward in this thread from the club address and keeps it in the thread,
 * sent or not. A reply quotes the email it answers and carries the headers that keep it threaded; a
 * forward carries that email's text and files.
 */
export async function sendMessage(env: Env, senderId: number | null, threadId: number, input: SendInput, zone: string) {
	const thread = await threadById(env.DB, threadId);
	if (!thread) return { ok: false, error: 'Thread not found.' };
	if (!recipientsOk(input.to, input.cc, input.bcc)) return { ok: false, error: 'Check the To, Cc and Bcc addresses.' };
	const isNew = input.mode === 'new';
	const forward = input.mode === 'forward';
	const messages = isNew ? [] : await threadMessages(env.DB, threadId);
	const of = isNew ? undefined : (messages.find((m) => m.id === input.of) ?? messages[messages.length - 1]);
	const refs = of && !forward ? [...of.refs.split(' ').filter(Boolean), of.message_id].filter(Boolean).slice(-20) : [];
	const subject = isNew
		? thread.subject
		: forward
			? /^\s*(fwd?|fw)\s*:/i.test(thread.subject) ? thread.subject : `Fwd: ${thread.subject}`
			: /^\s*re\s*:/i.test(thread.subject) ? thread.subject : `Re: ${thread.subject}`;

	// The email answered, quoted under the reply the way mail programs do; a forward carries it whole.
	let quoteText = '';
	let quoteHtml = '';
	let forwarded: { key: string; name: string; media_type: string; size: number }[] = [];
	if (of) {
		const when = new Date(of.created_at).toLocaleString('en-US', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' });
		const quoted = of.text.trim();
		if (forward) {
			const head = [`From: ${author(env, of)}`, `Date: ${when}`, `Subject: ${of.subject}`, `To: ${of.to_emails}`, ...(of.cc_emails ? [`Cc: ${of.cc_emails}`] : [])];
			quoteText = `\n\n---------- Forwarded message ---------\n${head.join('\n')}\n\n${quoted}`;
			quoteHtml = `<div style="margin-top:16px">---------- Forwarded message ---------<br>${head.map(escape).join('<br>')}<br><br>${escape(quoted).replace(/\n/g, '<br>')}</div>`;
			forwarded = await all(env.DB, 'SELECT key, name, media_type, size FROM inbox_attachments WHERE message_id = ? AND inline = 0 ORDER BY id', of.id);
		} else {
			quoteText = `\n\nOn ${when}, ${author(env, of)} wrote:\n${quoted.split('\n').map((l) => `> ${l}`).join('\n')}`;
			quoteHtml = `<p style="color:#666">On ${escape(when)}, ${escape(author(env, of))} wrote:</p><blockquote type="cite" style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${escape(quoted).replace(/\n/g, '<br>')}</blockquote>`;
		}
	}
	const inlineImages = input.inlineImages ?? [];
	const totalNewBytes = input.files.reduce((n, f) => n + f.bytes.byteLength, 0) + inlineImages.reduce((n, f) => n + f.bytes.byteLength, 0);
	if (forwarded.reduce((n, f) => n + f.size, 0) + totalNewBytes > REPLY_FILES_LIMIT)
		return { ok: false, error: 'The files together have to be under 18 MB.' };
	const carried = (await Promise.all(forwarded.map(async (f) => ({ ...f, bytes: await (await env.MAIL.get(f.key))?.arrayBuffer() })))).filter(
		(f): f is typeof f & { bytes: ArrayBuffer } => !!f.bytes
	);
	const { bodyHtml: fallbackHtml, plainText, hasRichHtml: fallbackRich } = renderComposedBody(input.text, inlineImages);
	const allowedCids = new Set(inlineImages.map((img) => img.cid));
	const sanitizedRich = input.html?.trim() ? sanitizeComposedHtml(input.html, allowedCids) : '';
	let bodyHtml = sanitizedRich || fallbackHtml;
	if (sanitizedRich) {
		for (const img of inlineImages) {
			if (!bodyHtml.includes(`cid:${img.cid}`)) {
				bodyHtml += `<p><img src="cid:${escape(img.cid)}" alt="${escape(img.name)}" style="max-width:100%;height:auto;border-radius:8px;display:block;margin:10px 0" /></p>`;
			}
		}
	}
	// Host inline images at public HTTPS URLs (/s/mail-img/<uuid>) so Outlook, Gmail, and Apple Mail
	// all render them reliably (Cloudflare Email Sending wraps attachments in multipart/mixed where
	// Outlook refuses to resolve cid: references).
	const appBase = (env.APP_URL || 'https://hub.agenticaiuw.com').replace(/\/$/, '');
	const inlineIds = inlineImages.map(() => crypto.randomUUID());
	const inlineKeys = inlineIds.map((uid) => `inline/${uid}`);
	await Promise.all(inlineImages.map((img, i) => env.MAIL.put(inlineKeys[i], img.bytes, { httpMetadata: { contentType: img.type || 'image/png' } })));
	for (let i = 0; i < inlineImages.length; i++) {
		const url = `${appBase}/s/mail-img/${inlineIds[i]}`;
		bodyHtml = bodyHtml.replaceAll(`src="cid:${escape(inlineImages[i].cid)}"`, `src="${escape(url)}"`);
	}
	const hasRichHtml = !!sanitizedRich || fallbackRich;
	const fullHtml = `<div style="font-family:system-ui,sans-serif;line-height:1.55">${bodyHtml}${quoteHtml}</div>`;

	const [to, ...alsoTo] = input.to;
	const cc = [...alsoTo, ...input.cc].map((email) => ({ name: '', email }));
	const bcc = input.bcc.map((email) => ({ name: '', email }));
	const mailBase = {
		cc,
		subject,
		text: plainText + quoteText,
		html: fullHtml,
		kind: 'inbox',
		headers: {
			...(!isNew && !forward && of?.message_id ? { 'In-Reply-To': `<${of.message_id}>` } : {}),
			...(refs.length ? { References: refs.map((r) => `<${r}>`).join(' ') } : {})
		},
		attachments: [
			...carried.map((f) => ({ filename: cleanName(f.name), content: toBase64(f.bytes), mimeType: f.media_type })),
			...input.files.map((f) => ({ filename: cleanName(f.name), content: toBase64(f.bytes), mimeType: f.type }))
		]
	};
	const result = await sendMail(env, to ? { ...mailBase, to: { name: '', email: to }, bcc } : { ...mailBase, bcc });

	const row = await first<{ id: number }>(
		env.DB,
		`INSERT INTO inbox_messages (thread_id, direction, message_id, in_reply_to, refs, from_name, from_email, to_emails, cc_emails, bcc_emails, subject, text, html, sent_by, error)
		 VALUES (?, 'out', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
		threadId,
		// Cloudflare picks the Message-ID; their reply's In-Reply-To names it.
		result.messageId ?? '',
		!isNew && !forward ? (of?.message_id ?? '') : '',
		refs.join(' '),
		env.MAIL_FROM_NAME,
		env.MAIL_FROM,
		input.to.join(', '),
		input.cc.join(', '),
		input.bcc.join(', '),
		subject,
		plainText + (forward ? quoteText : ''),
		hasRichHtml ? fullHtml : '',
		senderId,
		result.ok ? '' : (result.error ?? 'Not sent.')
	);
	const keys = input.files.map(() => `att/${crypto.randomUUID()}`);
	await Promise.all(input.files.map((f, i) => env.MAIL.put(keys[i], f.bytes, { httpMetadata: { contentType: f.type } })));
	const kept = [
		// A forward's files are the same objects as the original's.
		...carried.map((f) => [f.key, f.name, f.media_type, f.size, '', 0] as const),
		...input.files.map((f, i) => [keys[i], cleanName(f.name), f.type, f.bytes.byteLength, '', 0] as const),
		...inlineImages.map((img, i) => [inlineKeys[i], cleanName(img.name), img.type, img.bytes.byteLength, img.cid, 1] as const)
	];
	if (kept.length)
		await env.DB.batch(
			kept.map((k) =>
				env.DB.prepare('INSERT INTO inbox_attachments (message_id, key, name, media_type, size, content_id, inline) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(row!.id, ...k)
			)
		);
	if (result.ok) await run(env.DB, "UPDATE inbox_threads SET last_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), unread = 0 WHERE id = ?", threadId);
	return result;
}

/**
 * Starts a new conversation and sends the email from the club address. Sent threads start in Done
 * (and return to Open as unread if anyone replies); a failed send stays in Open with its error.
 */
export async function sendNewMessage(env: Env, senderId: number | null, subject: string, input: Omit<SendInput, 'mode' | 'of'>, zone: string): Promise<SendResult & { threadId?: number }> {
	const cleanSubject = subject.trim().slice(0, 500);
	if (!cleanSubject) return { ok: false, error: 'Add a subject.' };
	if (!recipientsOk(input.to, input.cc, input.bcc)) return { ok: false, error: 'Check the To, Cc and Bcc addresses.' };
	const totalBytes = input.files.reduce((n, f) => n + f.bytes.byteLength, 0) + (input.inlineImages ?? []).reduce((n, f) => n + f.bytes.byteLength, 0);
	if (totalBytes > REPLY_FILES_LIMIT)
		return { ok: false, error: 'The files together have to be under 18 MB.' };
	const row = await first<{ id: number }>(env.DB, "INSERT INTO inbox_threads (subject, status, unread) VALUES (?, 'done', 0) RETURNING id", cleanSubject);
	const threadId = row!.id;
	const result = await sendMessage(env, senderId, threadId, { ...input, mode: 'new', of: null }, zone);
	if (!result.ok) await run(env.DB, "UPDATE inbox_threads SET status = 'open' WHERE id = ?", threadId);
	return { ...result, threadId };
}

// ---------- sending later ----------

export type InboxScheduled = {
	id: number;
	thread_id: number;
	mode: 'reply' | 'forward' | 'new';
	of_message: number | null;
	to_emails: string;
	cc_emails: string;
	bcc_emails: string;
	text: string;
	files: string;
	send_at: string;
	created_by: number | null;
	sender?: string | null;
};

type WaitingFile = { key: string; name: string; type: string; size: number; inline?: 1; cid?: string };

const waitingFiles = (s: Pick<InboxScheduled, 'files'>): WaitingFile[] => {
	try {
		return JSON.parse(s.files);
	} catch {
		return [];
	}
};

/** Keeps an email to send at sendAt (a UTC time in ms). Its files wait in MAIL under sched/. */
export async function scheduleMessage(env: Env, senderId: number, threadId: number, input: SendInput, sendAt: number) {
	const inlineImages = input.inlineImages ?? [];
	const files: WaitingFile[] = [
		...input.files.map((f) => ({ key: `sched/${crypto.randomUUID()}`, name: cleanName(f.name), type: f.type, size: f.bytes.byteLength })),
		...inlineImages.map((img) => ({ key: `sched/${crypto.randomUUID()}`, name: cleanName(img.name), type: img.type, size: img.bytes.byteLength, inline: 1 as const, cid: img.cid }))
	];
	const allBytes = [...input.files.map((f) => ({ bytes: f.bytes, type: f.type })), ...inlineImages.map((img) => ({ bytes: img.bytes, type: img.type }))];
	await Promise.all(allBytes.map((f, i) => env.MAIL.put(files[i].key, f.bytes, { httpMetadata: { contentType: f.type } })));
	await run(
		env.DB,
		'INSERT INTO inbox_scheduled (thread_id, mode, of_message, to_emails, cc_emails, bcc_emails, text, files, send_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		threadId,
		input.mode,
		input.of,
		input.to.join(', '),
		input.cc.join(', '),
		input.bcc.join(', '),
		input.text,
		JSON.stringify(files),
		new Date(sendAt).toISOString(),
		senderId
	);
}

/** Starts a new conversation with an email scheduled to send later. */
export async function scheduleNewMessage(env: Env, senderId: number, subject: string, input: Omit<SendInput, 'mode' | 'of'>, sendAt: number) {
	const cleanSubject = subject.trim().slice(0, 500);
	const row = await first<{ id: number }>(env.DB, "INSERT INTO inbox_threads (subject, status, unread) VALUES (?, 'open', 0) RETURNING id", cleanSubject);
	const threadId = row!.id;
	await scheduleMessage(env, senderId, threadId, { ...input, mode: 'new', of: null }, sendAt);
	return threadId;
}

/** A thread's emails waiting to send, soonest first, with their files' names. */
export async function scheduledIn(db: D1Database, threadId: number) {
	const rows = await all<InboxScheduled>(
		db,
		'SELECT s.*, mb.name AS sender FROM inbox_scheduled s LEFT JOIN members mb ON mb.id = s.created_by WHERE s.thread_id = ? ORDER BY s.send_at, s.id',
		threadId
	);
	return rows.map(({ files, ...s }) => ({ ...s, files: waitingFiles({ files }).map((f) => ({ name: f.name, size: f.size })) }));
}

/** Cancels an email set to send later and lets go of its waiting files. Removes the thread too if nothing else is in it. */
export async function cancelScheduled(env: Env, threadId: number, id: number) {
	const row = await first<InboxScheduled>(env.DB, 'DELETE FROM inbox_scheduled WHERE id = ? AND thread_id = ? RETURNING *', id, threadId);
	if (!row) return { canceled: false, deletedThread: false };
	await Promise.all(waitingFiles(row).map((f) => env.MAIL.delete(f.key)));
	const remaining = await first<{ n: number }>(
		env.DB,
		'SELECT (SELECT COUNT(*) FROM inbox_messages WHERE thread_id = ?) + (SELECT COUNT(*) FROM inbox_scheduled WHERE thread_id = ?) AS n',
		threadId,
		threadId
	);
	let deletedThread = false;
	if (!remaining?.n) {
		await run(env.DB, 'DELETE FROM inbox_threads WHERE id = ?', threadId);
		deletedThread = true;
	}
	return { canceled: true, deletedThread };
}

/**
 * The cron's part: sends each email whose time has come, as the exec who set it. One that fails stays
 * in its thread with the reason, and the thread comes back to Open as unread.
 */
export async function sendDueScheduled(env: Env, now = new Date()) {
	const due = await all<InboxScheduled>(env.DB, 'SELECT * FROM inbox_scheduled WHERE send_at <= ? ORDER BY send_at LIMIT 20', now.toISOString());
	let sent = 0;
	let failed = 0;
	for (const s of due) {
		// Taken off the list first, so an overlapping run can't send it twice.
		if (!(await first(env.DB, 'DELETE FROM inbox_scheduled WHERE id = ? RETURNING id', s.id))) continue;
		const files = waitingFiles(s);
		const bodies = await Promise.all(files.map(async (f) => (await env.MAIL.get(f.key))?.arrayBuffer() ?? null));
		const input: SendInput = {
			mode: s.mode === 'forward' ? 'forward' : s.mode === 'new' ? 'new' : 'reply',
			of: s.of_message,
			to: list(s.to_emails),
			cc: list(s.cc_emails),
			bcc: list(s.bcc_emails),
			text: s.text,
			files: files.flatMap((f, i) => (!f.inline && bodies[i] ? [{ name: f.name, type: f.type, bytes: bodies[i] }] : [])),
			inlineImages: files.flatMap((f, i) => (f.inline && f.cid && bodies[i] ? [{ cid: f.cid, name: f.name, type: f.type, bytes: bodies[i] }] : []))
		};
		const result = await sendMessage(env, s.created_by, s.thread_id, input, env.TIMEZONE);
		if (result.ok) {
			sent++;
			if (input.mode === 'new')
				await run(env.DB, "UPDATE inbox_threads SET status = 'done' WHERE id = ? AND NOT EXISTS (SELECT 1 FROM inbox_messages WHERE thread_id = ? AND direction = 'in')", s.thread_id, s.thread_id);
		} else {
			failed++;
			await run(env.DB, "UPDATE inbox_threads SET status = 'open', unread = 1 WHERE id = ?", s.thread_id);
		}
		await Promise.all(files.map((f) => env.MAIL.delete(f.key)));
	}
	return { sent, failed };
}
