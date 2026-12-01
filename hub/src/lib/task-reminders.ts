import { addDays, clubTime, formatDate, formatTime, isDate, isTime, todayIn } from './dates.ts';

export type TaskReminderKey = 'assigned' | 'before' | 'due' | 'after' | 'overdue';

export const TASK_REMINDER_KEYS: readonly TaskReminderKey[] = ['assigned', 'before', 'due', 'after', 'overdue'];

export const TASK_REMINDER_OPTIONS: readonly { key: TaskReminderKey; label: string }[] = [
	{ key: 'assigned', label: 'When assigned' },
	{ key: 'before', label: 'Day before' },
	{ key: 'due', label: 'Day of' },
	{ key: 'after', label: 'Day after' },
	{ key: 'overdue', label: 'Keep reminding after' }
];

export const DEFAULT_TASK_REMINDERS: readonly TaskReminderKey[] = ['assigned', 'before', 'due', 'after'];
export const DEFAULT_TASK_REMINDERS_STR = DEFAULT_TASK_REMINDERS.join(',');

const VALID_KEYS = new Set<string>(TASK_REMINDER_KEYS);

export function parseReminders(value?: string | readonly TaskReminderKey[] | null): Set<TaskReminderKey> {
	if (value === undefined || value === null) return new Set(DEFAULT_TASK_REMINDERS);
	const raw = typeof value === 'string' ? value.split(',') : value;
	const out = new Set<TaskReminderKey>();
	for (const item of raw) {
		const k = item.trim();
		if (VALID_KEYS.has(k)) out.add(k as TaskReminderKey);
	}
	return out;
}

export function serializeReminders(keys: Iterable<string>): string {
	const set = new Set<string>();
	for (const k of keys) {
		const trimmed = k.trim();
		if (VALID_KEYS.has(trimmed)) set.add(trimmed);
	}
	return TASK_REMINDER_KEYS.filter((k) => set.has(k)).join(',');
}

export function hasReminder(value: string | readonly TaskReminderKey[] | null | undefined, key: TaskReminderKey): boolean {
	return parseReminders(value).has(key);
}

export function formatReminderSummary(value?: string | null, urgent?: number | boolean): string {
	const enabled = parseReminders(value);
	const parts: string[] = [];
	if (enabled.has('assigned')) parts.push('When assigned');
	if (enabled.has('before')) parts.push('Day before');
	if (enabled.has('due')) parts.push('Day of');
	if (enabled.has('overdue')) parts.push('Daily for 3 days after, then every 3 days');
	else if (enabled.has('after')) parts.push('Day after');
	if (urgent) parts.push('Urgent (every 2h once due)');
	return parts.length ? parts.join(' · ') : 'No automatic emails';
}

export type ReminderPreviewStep = {
	id: string;
	when: string;
	label: string;
	detail: string;
	tone: 'now' | 'before' | 'due' | 'after' | 'urgent';
	skipped?: string;
};

export type ReminderPreview = {
	steps: ReminderPreviewStep[];
	activeCount: number;
	ongoing: boolean;
};

const HOUR_MS = 3_600_000;
const TASK_SOON_HOURS = 4;

function formatClubDateTime(ms: number, today: string, timeZone: string): string {
	const d = new Date(ms);
	const day = todayIn(timeZone, d);
	const time = new Intl.DateTimeFormat('en-US', {
		hour: 'numeric',
		minute: '2-digit',
		timeZone
	}).format(d);
	return `${formatDate(day, today)}, ${time}`;
}

export function buildReminderPreview(opts: {
	due: string;
	dueTime?: string;
	reminders: Iterable<TaskReminderKey>;
	urgent?: boolean;
	today: string;
	nowMs: number;
	timeZone: string;
	mode: 'create' | 'edit';
}): ReminderPreview {
	const enabled = new Set<TaskReminderKey>(opts.reminders);
	const steps: ReminderPreviewStep[] = [];
	const timed = isTime(opts.dueTime);
	const validDue = isDate(opts.due);
	const dueAt = validDue && timed ? clubTime(opts.due, opts.dueTime!, opts.timeZone) : null;

	if (enabled.has('assigned')) {
		steps.push({
			id: 'assigned',
			when: opts.mode === 'create' ? 'Right away' : 'When added',
			label: 'Assignment email',
			detail: opts.mode === 'create' ? 'Sent as soon as you create this task' : 'Sent to anyone newly added to this task',
			tone: 'now'
		});
	}

	if (validDue) {
		if (enabled.has('before')) {
			if (dueAt !== null) {
				const ts = dueAt - 24 * HOUR_MS;
				steps.push({
					id: 'before',
					when: formatClubDateTime(ts, opts.today, opts.timeZone),
					label: 'Day-before reminder',
					detail: '24 hours before due, if still open',
					tone: 'before',
					skipped: ts <= opts.nowMs ? 'Already passed — won’t send' : undefined
				});
			} else {
				const day = addDays(opts.due, -1);
				const ts = clubTime(day, '09:00', opts.timeZone);
				steps.push({
					id: 'before',
					when: `${formatDate(day, opts.today)}, 9:00 AM`,
					label: 'Day-before reminder',
					detail: 'If still open',
					tone: 'before',
					skipped: day < opts.today || (day === opts.today && opts.nowMs >= ts) ? 'Already passed — won’t send' : undefined
				});
			}
		}

		if (enabled.has('due')) {
			if (dueAt !== null) {
				const ts = dueAt - TASK_SOON_HOURS * HOUR_MS;
				steps.push({
					id: 'due',
					when: formatClubDateTime(ts, opts.today, opts.timeZone),
					label: 'Due-day reminder',
					detail: `${TASK_SOON_HOURS} hours before due, if still open`,
					tone: 'due',
					skipped: ts <= opts.nowMs ? 'Already passed — won’t send' : undefined
				});
			} else {
				const ts = clubTime(opts.due, '09:00', opts.timeZone);
				steps.push({
					id: 'due',
					when: `${formatDate(opts.due, opts.today)}, 9:00 AM`,
					label: 'Due-day reminder',
					detail: 'If still open',
					tone: 'due',
					skipped: opts.due < opts.today || (opts.due === opts.today && opts.nowMs >= ts) ? 'Already passed — won’t send' : undefined
				});
			}
		}

		if (opts.urgent) {
			steps.push({
				id: 'urgent',
				when: timed ? `${formatDate(opts.due, opts.today)}, from ${formatTime(opts.dueTime!)}` : `${formatDate(opts.due, opts.today)}, from 7:00 PM`,
				label: 'Urgent reminders',
				detail: 'Every 2 hours while open (quiet 1:00–8:00 AM)',
				tone: 'urgent'
			});
		}

		if (enabled.has('overdue')) {
			const d1 = addDays(opts.due, 1);
			const d3 = addDays(opts.due, 3);
			const d6 = addDays(opts.due, 6);
			steps.push({
				id: 'overdue',
				when: `${formatDate(d1, opts.today)}, 9:00 AM`,
				label: 'Ongoing overdue reminders',
				detail: `Daily through ${formatDate(d3, opts.today)}, then every 3 days (e.g. ${formatDate(d6, opts.today)}) while open`,
				tone: 'after'
			});
		} else if (enabled.has('after')) {
			const day = addDays(opts.due, 1);
			const ts = clubTime(day, '09:00', opts.timeZone);
			steps.push({
				id: 'after',
				when: `${formatDate(day, opts.today)}, 9:00 AM`,
				label: 'Day-after reminder',
				detail: 'Final reminder if still open',
				tone: 'after',
				skipped: day < opts.today || (day === opts.today && opts.nowMs >= ts) ? 'Already passed — won’t send' : undefined
			});
		}
	}

	const activeCount = steps.filter((s) => !s.skipped).length;
	const ongoing = Boolean(validDue && (enabled.has('overdue') || opts.urgent));
	return { steps, activeCount, ongoing };
}
