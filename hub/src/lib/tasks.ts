import { formatDate } from './dates.ts';

export const URGENT_LABEL = 'Urgent: extra reminders every 2 hours from its due time, or from 7 PM that day if it has no time';

/** How often a task can repeat. On each one's due date the next is made and everyone on it is emailed. */
export const TASK_REPEATS: [string, string][] = [
	['0', 'Doesn’t repeat'],
	['1', 'Daily'],
	['7', 'Weekly'],
	['14', 'Every 2 weeks']
];

const repeatLabel = (days: number) => (days === 1 ? 'Every day' : days === 14 ? 'Every 2 weeks' : 'Every week');

export const repeatText = (t: { repeat_days: number; repeat_until: string | null }, today: string) =>
	`${repeatLabel(t.repeat_days)}${t.repeat_until ? `, until ${formatDate(t.repeat_until, today)}` : ''}`;

export const ACTIVITY_VERB: Record<string, string> = {
	created: 'created this task',
	comment: 'commented',
	reminded: 'sent a reminder',
	done: 'marked it done',
	reopened: 'reopened it',
	dropped: 'dropped it',
	edited: 'edited it',
	due_changed: 'changed the due date',
	reassigned: 'reassigned it',
	progress: 'moved it to In progress',
	unassigned: 'took someone off it'
};

type Foldable = { id: number; status: string; repeat_days: number; title: string; assignee_id: number; team_id: number | null; due_date: string; also?: number[] };

/** The copies of one person's daily task share these. */
export const dailyKey = (t: Pick<Foldable, 'title' | 'assignee_id' | 'team_id'>) => `${t.assignee_id}|${t.team_id ?? ''}|${t.title}`;

/**
 * A daily task gets a new copy each day, so someone who missed four days would see it five times.
 * This keeps one row per person: the oldest open day, carrying the later open days in `also`, so
 * checking it off checks off every day at once. Everything else passes through in order.
 */
export function foldDaily<T extends Foldable>(tasks: T[]): T[] {
	const days = new Map<string, T[]>();
	for (const t of tasks) if (t.repeat_days === 1 && t.status === 'open') days.set(dailyKey(t), [...(days.get(dailyKey(t)) ?? []), t]);
	const out: T[] = [];
	for (const t of tasks) {
		const copies = t.repeat_days === 1 && t.status === 'open' ? days.get(dailyKey(t))! : [t];
		if (copies.length < 2) {
			out.push(t);
			continue;
		}
		const oldest = copies.reduce((a, b) => (b.due_date < a.due_date ? b : a));
		if (t === oldest) out.push({ ...t, also: copies.filter((c) => c !== t).map((c) => c.id) });
	}
	return out;
}
