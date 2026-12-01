import { redirect } from '@sveltejs/kit';
import { clubTime, isDate, isTime } from '$lib/dates';
import { readForm, str, withNotice } from '$lib/server/form';
import { addressList, pickedFiles, recipientsOk, REPLY_FILES_LIMIT, scheduleNewMessage, sendNewMessage } from '$lib/server/inbox';
import { tooBig } from '$lib/server/meetings';
import { businessOnly } from '$lib/server/perm';
import type { Actions, PageServerLoad } from './$types';

const backUrl = (url: URL) => {
	const show = url.searchParams.get('show');
	return show === 'done' || show === 'sent' ? `/email/new?show=${show}` : '/email/new';
};

/** Compose a new email from the club's shared address in the Inbox reading pane. */
export const load: PageServerLoad = async ({ url, locals: { env, viewer } }) => {
	businessOnly(viewer);
	return {
		title: 'New email',
		active: 'inbox' as const,
		dev: !!env.DEV_MODE,
		configured: !!env.EMAIL,
		initialTo: url.searchParams.get('to')?.trim().slice(0, 2000) ?? '',
		initialSubject: url.searchParams.get('subject')?.trim().slice(0, 500) ?? ''
	};
};

/** Reads and validates a new email form, redirecting back with an error notice if anything is off. */
async function readNewCompose(request: Request, back: string) {
	if (tooBig(request, REPLY_FILES_LIMIT)) redirect(303, withNotice(back, 'error', 'inbox-files'));
	const form = await readForm(request);
	const to = addressList(str(form.to, 2000));
	const cc = addressList(str(form.cc, 2000));
	const bcc = addressList(str(form.bcc, 2000));
	const subject = str(form.subject, 500);
	const text = str(form.text, 50_000);
	if (!to || !cc || !bcc) redirect(303, withNotice(back, 'error', 'inbox-address'));
	const ccOnly = cc.filter((e) => !to.includes(e));
	const bccOnly = bcc.filter((e) => !to.includes(e) && !ccOnly.includes(e));
	if (!recipientsOk(to, ccOnly, bccOnly)) redirect(303, withNotice(back, 'error', 'inbox-address'));
	if (!subject) redirect(303, withNotice(back, 'error', 'inbox-subject'));
	if (!text) redirect(303, withNotice(back, 'error', 'inbox-message'));
	const files = await pickedFiles(form.file);
	if (!files) redirect(303, withNotice(back, 'error', 'inbox-files'));
	return { form, subject, input: { to, cc: ccOnly, bcc: bccOnly, text, files } };
}

export const actions: Actions = {
	send: async ({ request, url, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const back = backUrl(url);
		const { subject, input } = await readNewCompose(request, back);
		const sent = await sendNewMessage(env, viewer.id, subject, input, env.TIMEZONE);
		if (!sent.threadId) redirect(303, withNotice(back, 'error', 'inbox-email-failed'));
		redirect(303, `/email/${sent.threadId}?${sent.ok ? 'ok=inbox-email-sent' : 'error=inbox-email-failed'}#end`);
	},

	/** Outlook's Schedule send: kept until the time picked (club time), then the cron sends it. */
	schedule: async ({ request, url, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const back = backUrl(url);
		const { form, subject, input } = await readNewCompose(request, back);
		const [date, time] = str(form.send_at, 20).split('T');
		const at = isDate(date) && isTime(time) ? clubTime(date, time, env.TIMEZONE) : NaN;
		if (!(at > Date.now() + 60_000 && at < Date.now() + 366 * 86_400_000)) redirect(303, withNotice(back, 'error', 'inbox-when'));
		const threadId = await scheduleNewMessage(env, viewer.id, subject, input, at);
		redirect(303, `/email/${threadId}?ok=inbox-scheduled#end`);
	}
};
