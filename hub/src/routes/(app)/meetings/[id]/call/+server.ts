import { error, json } from '@sveltejs/kit';
import { loadMeeting } from '$lib/server/meeting-access';
import type { RequestHandler } from './$types';

/**
 * Built-in video conference endpoint for a meeting.
 * - Regular GET: returns live participant presence `{ count, peers }` for the meeting room.
 * - WebSocket upgrade GET: connects the authenticated member into the MeetingRoom Durable Object.
 */
export const GET: RequestHandler = async ({ params, request, url, locals: { env, viewer } }) => {
	const m = await loadMeeting(env, viewer, params.id);
	if (!m) error(404, 'Not found');

	if (!env.MEETING_ROOMS) {
		if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
			return new Response('Video calls require the MEETING_ROOMS Durable Object binding.', { status: 503 });
		}
		return json({ count: 0, peers: [] });
	}

	const stub = env.MEETING_ROOMS.get(env.MEETING_ROOMS.idFromName(`meeting-${m.id}`));

	if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
		const doUrl = new URL(url.toString());
		doUrl.pathname = `/meeting-${m.id}/ws`;
		const headers = new Headers(request.headers);
		headers.set('x-member-id', String(viewer.id));
		headers.set('x-member-name', viewer.name);
		headers.set('x-meeting-id', String(m.id));
		return stub.fetch(new Request(doUrl.toString(), { method: 'GET', headers }));
	}

	const res = await stub.fetch(`https://meeting-room/meeting-${m.id}/presence`);
	if (!res.ok) return json({ count: 0, peers: [] });
	return new Response(res.body, {
		status: 200,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
	});
};
