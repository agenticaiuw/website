import { redirect, type Handle, type HandleServerError } from '@sveltejs/kit';
import { bearerMember, sessionMember } from '$lib/server/auth';
import { loadViewer } from '$lib/server/db';
import { rebuildWebsiteQuietly } from '$lib/server/website';

/** Pages and endpoints anyone can reach: sign-in, the iPhone app's API, MCP (bearer-auth), CLI download, public meeting forms, the team sign-up form, the website's text and newsletter signup, Badger's (signed with its token), and iOS profiled's signed UDID enrollment callback. */
const PUBLIC = [/^\/(login|verify|logout|done|privacy|join)$/, /^\/api\/app\//, /^\/mcp$/, /^\/cli\.mjs$/, /^\/f\/[^/]+$/, /^\/api\/site$/, /^\/api\/newsletter$/, /^\/api\/bot\//, /^\/api\/hive-iphone\/enroll$/];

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

	// Everything else needs a signed-in, active roster member (cookie session or Bearer token).
	if (!PUBLIC.some((p) => p.test(url.pathname))) {
		const member = hasBearer ? await bearerMember(event) : await sessionMember(event);
		if (!member) {
			if (hasBearer) return new Response('Unauthorized.', { status: 401 });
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

export const handleError: HandleServerError = ({ error, status }) => {
	if (status !== 404) console.error(error);
	return { message: status === 404 ? 'Not found' : 'Something went wrong. Try again, and tell an exec if it keeps happening.' };
};
