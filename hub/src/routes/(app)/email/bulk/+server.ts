import { json, redirect } from '@sveltejs/kit';
import { id as parseId, list, readForm, str } from '$lib/server/form';
import { businessOnly } from '$lib/server/perm';
import type { RequestHandler } from './$types';

const CHUNK = 80;

export const POST: RequestHandler = async ({ request, locals: { env, viewer } }) => {
	businessOnly(viewer);
	const form = await readForm(request);
	const op = str(form.op, 20);
	const back = str(form.back, 300) || '/email';
	const ids = [...new Set(list(form.id).map((v) => parseId(v)).filter((n): n is number => n !== null))];
	if (ids.length && ['done', 'open', 'read', 'unread'].includes(op)) {
		const sql =
			op === 'done'
				? "UPDATE inbox_threads SET status = 'done', unread = 0 WHERE id IN"
				: op === 'open'
					? "UPDATE inbox_threads SET status = 'open' WHERE id IN"
					: op === 'read'
						? 'UPDATE inbox_threads SET unread = 0 WHERE id IN'
						: 'UPDATE inbox_threads SET unread = 1 WHERE id IN';
		const stmts = [];
		for (let i = 0; i < ids.length; i += CHUNK) {
			const part = ids.slice(i, i + CHUNK);
			stmts.push(env.DB.prepare(`${sql} (${part.map(() => '?').join(', ')})`).bind(...part));
		}
		await env.DB.batch(stmts);
	}
	if (request.headers.get('accept')?.includes('application/json')) {
		return json({ ok: true, count: ids.length });
	}
	redirect(303, back.startsWith('/') ? back : '/email');
};
