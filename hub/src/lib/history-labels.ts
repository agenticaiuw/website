// Plain words for the Edit history entries the hub records by itself for every change. Those are
// stored as the request ("POST /tasks/259/status"); this says what the person did.

export type RefType = 'task' | 'board_task' | 'meeting' | 'team' | 'person' | 'email';
export type Ref = { type: RefType; id: string };
export type HistoryLabel = {
	/** What happened: "Marked done". It reads on its own when the thing is gone or has no name. */
	text: string;
	/** What it happened to. Its name is looked up and shown after a colon. */
	of?: Ref;
	/** A name already in hand (a new task's title), shown after a colon. */
	name?: string;
	/** A second line: the comment, the reason. */
	detail?: string;
	/** Someone or something else it involved; their name goes on the second line. */
	about?: Ref;
};

const RAW = /^(POST|PUT|PATCH|DELETE) (\/[^?]*)(?:\?\/([\w-]+))?$/;

/** Whether a stored summary is one of the hub's own "POST /path" records. */
export const isRawSummary = (summary: string) => RAW.test(summary);

const isId = (s: string | undefined): s is string => !!s && /^\d+$/.test(s);

/** What a "POST /path" record means, or null when the summary is already in words. */
export function labelFor(summary: string, payload: Record<string, unknown> = {}): HistoryLabel | null {
	const m = RAW.exec(summary);
	if (!m) return null;
	const [head, a, b, c, d] = m[2].split('/').filter(Boolean);
	const action = m[3] ?? '';
	const text = (key: string) => (typeof payload[key] === 'string' ? (payload[key] as string).trim().replace(/\s+/g, ' ').slice(0, 200) : '');
	const person = (id: string | undefined): Ref | undefined => (isId(id) ? { type: 'person', id } : undefined);

	if (head === 'tasks' || (head === 'api' && a === 'app' && b === 'tasks')) {
		const [id, step] = head === 'api' ? [c, d] : [a, b];
		if (!id) return { text: 'Created a task', name: text('title') };
		if (id === 'bulk') {
			const op = text('op');
			return { text: op === 'done' ? 'Marked several tasks done' : op === 'drop' ? 'Dropped several tasks' : op === 'due' ? 'Moved the due date of several tasks' : 'Changed several tasks' };
		}
		const of: Ref = { type: 'task', id };
		if (!step) return { text: 'Edited a task', of };
		if (step === 'status') {
			const status = text('status');
			return { text: status === 'done' ? 'Marked done' : status === 'open' ? 'Marked not done' : status === 'dropped' ? 'Dropped a task' : 'Changed a task', of };
		}
		if (step === 'comment') return { text: 'Commented on a task', of, detail: text('body') };
		if (step === 'remind') return { text: 'Sent a reminder', of, detail: text('message') };
		if (step === 'remove') return { text: 'Took someone off a task', of };
		if (step === 'board-move') return { text: 'Moved a task', of };
		return { text: 'Changed a task', of };
	}

	if (head === 'board-tasks' && a) {
		const of: Ref = { type: 'board_task', id: a };
		if (b === 'claim') return { text: 'Took a team task', of };
		if (b === 'comment') return { text: 'Commented on a team task', of, detail: text('body') };
		if (b === 'edit') return { text: 'Edited a team task', of };
		if (b === 'move') {
			const status = text('status');
			return { text: status === 'done' ? 'Marked a team task done' : status === 'dropped' ? 'Dropped a team task' : 'Moved a team task', of };
		}
		return { text: 'Changed a team task', of };
	}

	if (head === 'meetings') {
		if (!a) return { text: 'Created a meeting', name: text('title') };
		const of: Ref = { type: 'meeting', id: a };
		if (!b) return { text: 'Edited a meeting', of, detail: text('reason') };
		if (b === 'delete') return { text: 'Cancelled a meeting', of, detail: text('reason') };
		if (b === 'agenda') return { text: 'Edited the agenda', of };
		if (b === 'actions') return { text: 'Added an action item', of, detail: text('title') };
		if (b === 'announce') return { text: 'Emailed everyone about a meeting', of };
		if (b === 'attendance') return { text: 'Took attendance', of };
		if (b === 'check-in') return { text: 'Checked in', of };
		if (b === 'checklist') return { text: 'Edited the checklist', of };
		if (b === 'decisions') return { text: 'Edited the decisions', of };
		if (b === 'files') return { text: d === 'remove' ? 'Removed a file from a meeting' : 'Added a file to a meeting', of };
		if (b === 'form') return { text: c === 'delete' ? 'Removed a meeting form' : 'Edited a meeting form', of };
		if (b === 'library-links') return { text: d === 'remove' ? 'Removed a link from a meeting' : 'Added a link to a meeting', of };
		if (b === 'summary') return { text: 'Edited the summary', of };
		if (b === 'update') return { text: 'Wrote an update', of };
		return { text: 'Changed a meeting', of };
	}

	if (head === 'teams' && a) {
		const of: Ref = { type: 'team', id: a };
		if (!b) return { text: 'Edited a team', of };
		if (b === 'board') return { text: 'Created a team task', name: text('title'), about: of };
		if (b === 'context' || b === 'handbook' || b === 'profile') return { text: 'Edited a team page', of };
		if (b === 'files') return { text: d === 'remove' ? 'Removed a file from a team' : 'Added a file to a team', of };
		if (b === 'members') {
			if (!c) return { text: 'Added a member', of, about: person(text('member')), detail: text('name') };
			return { text: d === 'remove' ? 'Removed a member' : 'Changed a member’s role', of, about: person(c) };
		}
		if (b === 'merge') return { text: 'Merged a team', of };
		if (b === 'subteams') {
			if (!c) return { text: 'Added a subteam', of, detail: text('name') };
			if (d === 'members') return { text: 'Added a subteam member', of, about: person(text('member')) };
			return { text: 'Edited a subteam', of, detail: text('name') };
		}
		return { text: 'Changed a team', of };
	}

	if (head === 'people') {
		if (!a) return { text: 'Edited website text' };
		if (a === 'add') return { text: 'Added people' };
		if (a === 'import') return { text: 'Imported people' };
		return { text: 'Edited a person', of: person(a) };
	}

	if (head === 'email') {
		if (a === 'new') return { text: action === 'schedule' ? 'Scheduled an email' : 'Sent an email', name: text('subject') };
		if (a === 'bulk') return { text: 'Changed several emails' };
		if (a === 'digest') return { text: 'Sent the exec digest' };
		if (a === 'invite') return { text: 'Sent hub invites' };
		if (a === 'run') return { text: 'Sent the daily reminders' };
		if (a === 'test') return { text: 'Sent a test email' };
		const words: Record<string, string> = {
			send: 'Sent a reply',
			schedule: 'Scheduled a reply',
			cancel: 'Cancelled a scheduled reply',
			done: 'Marked an email done',
			reopen: 'Reopened an email',
			unread: 'Marked an email unread'
		};
		return { text: words[action] ?? 'Changed an email', of: isId(a) ? { type: 'email', id: a } : undefined };
	}

	if (head === 'files') return { text: 'Uploaded a file' };
	if (head === 'photos') {
		const op = text('op');
		return { text: op === 'share-link' ? 'Made a photo share link' : op === 'group-photos' ? 'Grouped photos' : op === 'rename-group' ? 'Renamed a photo group' : 'Changed photos', detail: text('new_group') || text('photo_group') };
	}
	if (head === 'forms') return { text: action === 'submit' ? 'Submitted the Club Needs Form' : 'Edited the Club Needs Form' };
	if (head === 'settings') return { text: 'Edited their profile' };
	if (head === 'availability') return { text: 'Set their weekly hours' };
	if (head === 'connect') return { text: 'Created an MCP & CLI token' };
	if (head === 'passkeys') return { text: b === 'revoke' ? 'Removed a passkey' : 'Added a passkey' };
	if (head === 'hive-iphone') return { text: 'Registered an iPhone' };
	if (head === 'site') {
		if (a === 'posts') return { text: action === 'add' ? 'Added a social post' : action === 'delete' ? 'Deleted a social post' : 'Edited a social post' };
		return { text: 'Restored website text' };
	}
	// Anything not named above still reads as words; the page it came from goes on the second line.
	return { text: 'Made a change', detail: m[2] };
}
