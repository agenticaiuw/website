const enc = new TextEncoder();

export type SharePayload =
	| { kind: 'photos' }
	| { kind: 'photo-group'; group: string }
	| { kind: 'photo'; key: string }
	| { kind: 'meeting'; id: number };

function b64url(bytes: ArrayBuffer | Uint8Array): string {
	const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	let s = '';
	for (const b of arr) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(str: string): Uint8Array | null {
	try {
		const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
		const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
		const out = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
		return out;
	} catch {
		return null;
	}
}

async function sign(secret: string, data: string): Promise<string> {
	const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`share:${data}`));
	return b64url(sig);
}

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

export async function createShareToken(secret: string, payload: SharePayload): Promise<string> {
	const body = b64url(enc.encode(JSON.stringify(payload)));
	const sig = await sign(secret, body);
	return `${body}.${sig}`;
}

export async function verifyShareToken(secret: string, token: string): Promise<SharePayload | null> {
	const dot = token.indexOf('.');
	if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
	const body = token.slice(0, dot);
	const sig = token.slice(dot + 1);
	if (!body || !sig) return null;
	const expected = await sign(secret, body);
	if (!timingSafeEqual(sig, expected)) return null;
	const bytes = unb64url(body);
	if (!bytes) return null;
	try {
		const parsed = JSON.parse(new TextDecoder().decode(bytes)) as SharePayload;
		if (!parsed || typeof parsed !== 'object' || typeof parsed.kind !== 'string') return null;
		return parsed;
	} catch {
		return null;
	}
}

const PREVIEW_BOT_RE = /Discordbot|Twitterbot|Slackbot|facebookexternalhit|LinkedInBot|WhatsApp|TelegramBot|Applebot|Embedly|Pinterest|iMessageLinkPreview/i;

export function isLinkPreviewBot(userAgent: string | null): boolean {
	return Boolean(userAgent && PREVIEW_BOT_RE.test(userAgent));
}

function esc(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderOgHtml(opts: {
	title: string;
	description: string;
	url: string;
	image?: string;
	siteName?: string;
}): Response {
	const site = opts.siteName ?? 'Agentic AI UW Hub';
	const lines = [
		'<!doctype html>',
		'<html lang="en">',
		'<head>',
		'<meta charset="utf-8">',
		`<title>${esc(opts.title)}</title>`,
		`<meta property="og:site_name" content="${esc(site)}">`,
		'<meta property="og:type" content="website">',
		`<meta property="og:title" content="${esc(opts.title)}">`,
		`<meta property="og:description" content="${esc(opts.description)}">`,
		`<meta property="og:url" content="${esc(opts.url)}">`,
		'<meta name="theme-color" content="#c5050c">',
		opts.image
			? `<meta property="og:image" content="${esc(opts.image)}">\n<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:image" content="${esc(opts.image)}">`
			: '<meta name="twitter:card" content="summary">',
		`<meta name="twitter:title" content="${esc(opts.title)}">`,
		`<meta name="twitter:description" content="${esc(opts.description)}">`,
		'</head>',
		`<body><p>${esc(opts.title)} — Sign in at <a href="${esc(opts.url)}">${esc(opts.url)}</a>.</p></body>`,
		'</html>'
	];
	return new Response(lines.join('\n'), {
		headers: {
			'Content-Type': 'text/html; charset=utf-8',
			'Cache-Control': 'private, no-store',
			Vary: 'User-Agent, Cookie'
		}
	});
}

export function formatPhotoDayDate(takenAt: string, updatedAt: string): string {
	const raw = (takenAt || updatedAt || '').trim();
	const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
	if (!m) return '';
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
	if (Number.isNaN(d.getTime())) return '';
	return d.toLocaleDateString('en-US', {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		timeZone: 'UTC'
	});
}
