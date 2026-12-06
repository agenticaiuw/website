import { error } from '@sveltejs/kit';
import { first } from '$lib/server/db';
import { id } from '$lib/server/form';
import { businessOnly } from '$lib/server/perm';
import type { PageServerLoad } from './$types';

type LogRow = { id: number; to_email: string; subject: string; kind: string; status: string; error: string; created_at: string; html: string; bcc: string };

/** Makes every link in a saved email open in a new tab. */
const withBase = (html: string) =>
	html.includes('<head>') ? html.replace('<head>', '<head><base target="_blank">') : html.replace('<html>', '<html><head><base target="_blank"></head>');

/** One email from the Sent folder, shown the way the person got it. */
export const load: PageServerLoad = async ({ params, locals: { env, viewer } }) => {
	businessOnly(viewer);
	const emailId = /^[0-9]+$/.test(params.id) ? id(params.id) : null;
	const r = emailId ? await first<LogRow>(env.DB, "SELECT * FROM email_log WHERE id = ? AND kind != 'login'", emailId) : null;
	if (!r) error(404, 'Not found');
	const linked =
		r.kind === 'inbox'
			? await first<{ thread_id: number }>(
					env.DB,
					`SELECT thread_id FROM inbox_messages
					 WHERE direction = 'out' AND subject = ?
					 ORDER BY abs(julianday(created_at) - julianday(?)) ASC, id DESC
					 LIMIT 1`,
					r.subject,
					r.created_at
				)
			: null;
	return {
		title: r.subject,
		active: 'inbox' as const,
		threadId: linked?.thread_id ?? null,
		email: { id: r.id, subject: r.subject, to: r.bcc ? r.bcc.split(', ').join(', ') : r.to_email, kind: r.kind, status: r.status, error: r.error, created_at: r.created_at, html: r.html ? withBase(r.html) : '' }
	};
};
