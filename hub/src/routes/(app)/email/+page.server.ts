import { groupStatus } from '$lib/server/google-group';
import type { PageServerLoad } from './$types';

/**
 * The Inbox with nothing picked: the list, and an empty reading pane beside it on wide screens. In
 * the Sent folder the pane shows how the hub's email is connected, including the Google Group.
 */
export const load: PageServerLoad = async ({ url, locals: { env } }) => ({
	title: 'Email',
	active: 'inbox' as const,
	sending: url.searchParams.get('show') === 'sent' ? { dev: !!env.DEV_MODE, configured: !!env.EMAIL, google: await groupStatus(env) } : null
});
