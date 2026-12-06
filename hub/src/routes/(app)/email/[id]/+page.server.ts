import { error, redirect } from '@sveltejs/kit';
import { clubTime, isDate, isTime } from '$lib/dates';
import { first, run } from '$lib/server/db';
import { id, readForm, str } from '$lib/server/form';
import {
	addressList,
	cancelScheduled,
	frameHtml,
	isForward,
	pickedFiles,
	pickedInlineImages,
	recipientsOk,
	REPLY_FILES_LIMIT,
	replyTargets,
	scheduledIn,
	scheduleMessage,
	sendMessage,
	splitQuote,
	threadById,
	threadMessages,
	unreadCount,
	type SendInput
} from '$lib/server/inbox';
import { tooBig } from '$lib/server/meetings';
import { businessOnly } from '$lib/server/perm';
import type { Env } from '$lib/types';
import type { Actions, PageServerLoad } from './$types';

const threadId = (param: string) => (/^[0-9]+$/.test(param) ? id(param) : null);

/** One conversation, oldest email first, in the reading pane. Opening it marks it read for every exec. */
export const load: PageServerLoad = async ({ params, url, locals: { env, viewer } }) => {
	businessOnly(viewer);
	const tid = threadId(params.id);
	const thread = tid ? await threadById(env.DB, tid) : null;
	if (!thread) error(404, 'Not found');
	if (thread.id !== tid) redirect(307, `/email/${thread.id}${url.search}`);
	if (thread.unread) await run(env.DB, 'UPDATE inbox_threads SET unread = 0 WHERE id = ?', thread.id);
	const [messages, unread, scheduled] = await Promise.all([threadMessages(env.DB, thread.id), unreadCount(env.DB), scheduledIn(env.DB, thread.id)]);
	const domain = env.MAIL_FROM.split('@')[1];
	return {
		title: thread.subject,
		active: 'inbox' as const,
		from: env.MAIL_FROM,
		thread,
		// The sidebar's count, now that this one is read (the layout counted before).
		unread,
		scheduled,
		messages: messages.map(({ html, text, ...m }) => {
			const forward = isForward(m.subject);
			// The earlier emails a reply quotes fold away; a forward's quoted email is the point of it.
			const split = forward ? { text, quote: '' } : splitQuote(text);
			return {
				...m,
				text: split.text,
				quote: split.quote,
				forward,
				frame: html ? frameHtml(html, m.files) : '',
				reply: replyTargets([m], domain),
				files: m.files.filter((f) => !f.inline)
			};
		})
	};
};

/** The compose form: a reply or forward, its addresses, words and files. Sends the exec back with the reason if something's off. */
async function readCompose(request: Request, back: string, env: Env, tid: number, showPart = '') {
	const errUrl = (code: string) => `${back}?${showPart}error=${code}#reply`;
	if (tooBig(request, REPLY_FILES_LIMIT)) redirect(303, errUrl('inbox-files'));
	const form = await readForm(request);
	const mode = form.mode === 'forward' ? 'forward' : 'reply';
	const to = addressList(str(form.to, 2000));
	const cc = addressList(str(form.cc, 2000));
	const bcc = addressList(str(form.bcc, 20_000));
	const text = str(form.text, 50_000);
	const html = str(form.html, 120_000);
	if (!to || !cc || !bcc) redirect(303, errUrl('inbox-address'));
	const ccOnly = cc.filter((e) => !to.includes(e));
	const sameBccOf = typeof form.same_bcc_of === 'string' && /^[0-9]+$/.test(form.same_bcc_of) ? Number(form.same_bcc_of) : null;
	let copiedBcc: string[] = [];
	if (sameBccOf) {
		const orig = await first<{ bcc_emails: string }>(env.DB, 'SELECT bcc_emails FROM inbox_messages WHERE id = ? AND thread_id = ?', sameBccOf, tid);
		if (orig?.bcc_emails) {
			copiedBcc = orig.bcc_emails
				.split(',')
				.map((s) => s.trim().toLowerCase())
				.filter(Boolean);
		}
	}
	const bccOnly = [...new Set([...bcc, ...copiedBcc])].filter((e) => !to.includes(e) && !ccOnly.includes(e));
	if (!recipientsOk(to, ccOnly, bccOnly)) redirect(303, errUrl('inbox-address'));
	const files = await pickedFiles(form.file);
	if (!files) redirect(303, errUrl('inbox-files'));
	const usedBytes = files.reduce((n, f) => n + f.bytes.byteLength, 0);
	const inlineImages = await pickedInlineImages(form.inline_image, form.inline_cid, REPLY_FILES_LIMIT - usedBytes);
	if (!inlineImages) redirect(303, errUrl('inbox-files'));
	// A forward can go without a note; a reply needs words or an inline image.
	if (!text && !inlineImages.length && mode === 'reply') redirect(303, errUrl('inbox-empty'));
	const of = typeof form.of === 'string' && /^[0-9]+$/.test(form.of) ? Number(form.of) : null;
	const input: SendInput = { mode, of, to, cc: ccOnly, bcc: bccOnly, text: text || (inlineImages.length ? '[Image]' : ''), html, files, inlineImages };
	return { form, input };
}

function sentPrefix(url: URL) {
	if (url.searchParams.get('show') !== 'sent') return '';
	return url.searchParams.get('auto') === '1' ? 'show=sent&auto=1&' : 'show=sent&';
}

export const actions: Actions = {
	send: async ({ params, request, url, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const tid = (await threadById(env.DB, threadId(params.id) ?? 0))?.id;
		if (!tid) error(404, 'Not found');
		const showPart = sentPrefix(url);
		const back = `/email/${tid}`;
		const { form, input } = await readCompose(request, back, env, tid, showPart);
		const sent = await sendMessage(env, viewer.id, tid, input, env.TIMEZONE);
		const ok = input.mode === 'forward' ? 'inbox-forwarded' : 'inbox-sent';
		if (sent.ok && form.done === 'on') {
			await run(env.DB, "UPDATE inbox_threads SET status = 'done' WHERE id = ?", tid);
			redirect(303, showPart ? `${back}?${showPart}ok=${ok}-done#end` : `/email?ok=${ok}-done`);
		}
		redirect(303, `${back}?${showPart}${sent.ok ? `ok=${ok}` : 'error=inbox-failed'}#${sent.ok ? 'end' : 'reply'}`);
	},

	/** Outlook's Schedule send: kept until the time picked (club time), then the cron sends it. */
	schedule: async ({ params, request, url, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const tid = (await threadById(env.DB, threadId(params.id) ?? 0))?.id;
		if (!tid) error(404, 'Not found');
		const showPart = sentPrefix(url);
		const back = `/email/${tid}`;
		const { form, input } = await readCompose(request, back, env, tid, showPart);
		const [date, time] = str(form.send_at, 20).split('T');
		const at = isDate(date) && isTime(time) ? clubTime(date, time, env.TIMEZONE) : NaN;
		if (!(at > Date.now() + 60_000 && at < Date.now() + 366 * 86_400_000)) redirect(303, `${back}?${showPart}error=inbox-when#reply`);
		await scheduleMessage(env, viewer.id, tid, input, at);
		if (form.done === 'on') {
			await run(env.DB, "UPDATE inbox_threads SET status = 'done' WHERE id = ?", tid);
			redirect(303, showPart ? `${back}?${showPart}ok=inbox-scheduled-done#end` : '/email?ok=inbox-scheduled-done');
		}
		redirect(303, `${back}?${showPart}ok=inbox-scheduled#end`);
	},

	cancel: async ({ params, request, url, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const tid = (await threadById(env.DB, threadId(params.id) ?? 0))?.id;
		if (!tid) error(404, 'Not found');
		const showPart = sentPrefix(url);
		const form = await readForm(request);
		const sid = typeof form.scheduled === 'string' && /^[0-9]+$/.test(form.scheduled) ? Number(form.scheduled) : 0;
		const { deletedThread } = await cancelScheduled(env, tid, sid);
		redirect(303, deletedThread ? `/email?${showPart}ok=inbox-canceled` : `/email/${tid}?${showPart}ok=inbox-canceled`);
	},

	done: async ({ params, url, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const tid = (await threadById(env.DB, threadId(params.id) ?? 0))?.id;
		if (tid) await run(env.DB, "UPDATE inbox_threads SET status = 'done' WHERE id = ?", tid);
		const showPart = sentPrefix(url);
		redirect(303, showPart && tid ? `/email/${tid}?${showPart}ok=inbox-done` : '/email?ok=inbox-done');
	},

	reopen: async ({ params, url, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const tid = (await threadById(env.DB, threadId(params.id) ?? 0))?.id;
		if (tid) await run(env.DB, "UPDATE inbox_threads SET status = 'open' WHERE id = ?", tid);
		const showPart = sentPrefix(url);
		redirect(303, `/email/${tid}?${showPart}ok=reopened`);
	},

	unread: async ({ params, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const tid = (await threadById(env.DB, threadId(params.id) ?? 0))?.id;
		if (tid) await run(env.DB, 'UPDATE inbox_threads SET unread = 1 WHERE id = ?', tid);
		redirect(303, '/email');
	}
};
