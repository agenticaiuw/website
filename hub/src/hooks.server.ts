import { redirect, type Handle, type HandleServerError } from '@sveltejs/kit';
import { bearerMember, sessionMember } from '$lib/server/auth';
import { loadViewer } from '$lib/server/db';
import { badgerDiscordMember } from '$lib/server/discord-member';
import { isLinkPreviewBot, renderOgHtml } from '$lib/server/share';
import { rebuildWebsiteQuietly } from '$lib/server/website';

/** Pages and endpoints anyone can reach: sign-in, the iPhone app's API, MCP (bearer-auth), CLI download, public meeting forms, the team sign-up form, the website's text and newsletter signup, Badger's (signed with its token), signed share preview links, and iOS profiled's signed UDID enrollment callback. */
const PUBLIC = [/^\/(login|verify|logout|done|privacy|join)$/, /^\/api\/app\//, /^\/mcp$/, /^\/cli\.mjs$/, /^\/f\/[^/]+$/, /^\/s\//, /^\/api\/site$/, /^\/api\/newsletter$/, /^\/api\/bot\//, /^\/api\/hive-iphone\/enroll$/];

function safePagePreview(url: URL): { title: string; description: string } {
	const p = url.pathname;
	if (p === '/photos') return { title: 'Photos — Agentic AI UW Hub', description: 'Club photo gallery in the Hub. Sign in to view.' };
	if (p.startsWith('/meetings')) return { title: 'Meetings — Agentic AI UW Hub', description: 'Club meetings and agendas in the Hub. Sign in to view.' };
	if (p.startsWith('/handbook')) return { title: 'Knowledge base — Agentic AI UW Hub', description: 'Club handbook and documentation. Sign in to view.' };
	if (p.startsWith('/tasks')) return { title: 'Tasks — Agentic AI UW Hub', description: 'Club tasks and boards in the Hub. Sign in to view.' };
	if (p.startsWith('/teams')) return { title: 'Teams — Agentic AI UW Hub', description: 'Club team workspace in the Hub. Sign in to view.' };
	return { title: 'Agentic AI UW Hub', description: 'Member hub for Agentic AI UW. Sign in to view.' };
}

/** Endpoints called from outside the Hub's browser session (check their own origin, Bearer token, or signed enrollment token). */
const CROSS_ORIGIN_OK = /^(\/api\/newsletter|\/api\/hive-iphone\/enroll|\/mcp)$/;

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.env = event.platform!.env;
	const { request, url } = event;
	const hasBearer = /^Bearer\s+\S+$/i.test(request.headers.get('Authorization') ?? '');

	// Every browser form posts to this site. Refuse cross-site posts on top of SameSite cookies.
	// Bearer-authenticated API/MCP requests do not rely on ambient cookies.
	if (request.method !== 'GET' && request.method !== 'HEAD' && !CROSS_ORIGIN_OK.test(url.pathname) && !hasBearer) {
		const origin = request.headers.get('Origin');
		const site = request.headers.get('Sec-Fetch-Site');
		if ((origin && origin !== url.origin) || (site && site !== 'same-origin' && site !== 'none')) {
			return new Response('Cross-site request refused.', { status: 403 });
		}
	}

	// Everything else needs a signed-in, active roster member (cookie session, personal Bearer token, or Badger Discord-linked token).
	if (!PUBLIC.some((p) => p.test(url.pathname))) {
		let member = null;
		if (hasBearer) {
			const badger = await badgerDiscordMember(event.locals.env, request);
			member = badger.isBadger ? badger.member : await bearerMember(event);
		} else {
			member = await sessionMember(event);
		}
		if (!member) {
			if (hasBearer) return new Response('Unauthorized.', { status: 401 });
			if (request.method === 'GET' && isLinkPreviewBot(request.headers.get('User-Agent'))) {
				const preview = safePagePreview(url);
				return renderOgHtml({ ...preview, url: url.href });
			}
			if (request.method !== 'GET') redirect(302, '/login');
			redirect(302, `/login?next=${encodeURIComponent(url.pathname + url.search)}`);
		}
		event.locals.viewer = await loadViewer(event.locals.env.DB, member);
	}

	const response = await resolve(event);
	if (response.status === 101) return response;
	// A save may have changed the website's text (a section, a team's people): rebuild it if so.
	if (request.method === 'POST' && response.status < 400 && !CROSS_ORIGIN_OK.test(url.pathname)) event.platform?.ctx.waitUntil(rebuildWebsiteQuietly(event.locals.env));
	try {
		response.headers.set('X-Frame-Options', 'DENY');
		response.headers.set('Referrer-Policy', 'same-origin');
		response.headers.set('X-Content-Type-Options', 'nosniff');
		// The public website content is the same for everyone; let it be cached briefly.
		response.headers.set('Cache-Control', url.pathname === '/api/site' ? 'public, max-age=15' : 'no-store');
	} catch {
		// Some responses (a proxied fetch) have fixed headers.
	}
	return response;
};

export const handleError: HandleServerError = ({ error, event, status }) => {
	if (status !== 404) console.error('[hub error]', event.url.pathname, error);
	const detail = error instanceof Error ? error.message : String(error ?? '');
	const isExecViewer = event.locals.viewer?.role === 'exec';
	return {
		message:
			status === 404
				? 'Not found'
				: isExecViewer && detail
					? `Something went wrong (${detail.slice(0, 180)}). Try reloading.`
					: 'Something went wrong. Try again, and tell an exec if it keeps happening.'
	};
};
