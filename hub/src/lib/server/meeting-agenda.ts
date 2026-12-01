import { checklistKey, decisionKey, parseAgendaDocument, planLines, sameChecklistLine, sameDecisionLine } from '../agenda-doc.ts';

export type ChecklistRow = { id: number; title: string; done: number };
export type DecisionRow = { id: number; question: string; summary: string; decided_by: number | null };
/** The text as it was when the editor opened, and the record behind each of its checklist and decision lines. */
export type Opened = { base: string; checklistIds: number[]; decisionIds: number[] };
export type Write = { sql: string; params: (string | number | null)[] };

/**
 * Everything one save of the agenda text writes: the agenda's own text, and the checklist items and
 * decisions its Checklist and Decisions lines add, change or remove.
 *
 * From the editor (`opened`), only what the person changed is written, so a tick or a decision someone
 * else recorded while the editor was open stays, and a heading they deleted clears its list. Without it
 * (the MCP server and CLI), a list is made to match the text when the text has its heading and is left
 * alone when it doesn't.
 */
export function agendaWrites(input: {
	meetingId: number;
	viewerId: number;
	text: string;
	opened?: Opened;
	checklist: ChecklistRow[];
	decisions: DecisionRow[];
	now: string;
}) {
	const { meetingId, viewerId, opened, now } = input;
	const doc = parseAgendaDocument(input.text);
	const base = opened ? parseAgendaDocument(opened.base) : null;
	const agenda = doc.agenda.slice(0, 50_000);
	const writes: Write[] = [
		{ sql: 'UPDATE meetings SET agenda = ? WHERE id = ?', params: [agenda, meetingId] },
		{ sql: 'UPDATE meeting_agenda SET removed = 1 WHERE meeting_id = ? AND removed = 0', params: [meetingId] }
	];
	// The lines as the editor opened them, each with its record; what is stored now when that isn't known.
	const opening = <T>(lines: T[] | null | undefined, ids: number[] | undefined, stored: { id: number; line: T }[]) =>
		lines && ids && lines.length === ids.length ? lines.map((line, i) => ({ id: ids[i], line })) : stored;

	const items = doc.checklist ?? (base ? [] : null);
	if (items) {
		const before = opening(
			base?.checklist,
			opened?.checklistIds,
			input.checklist.map((c) => ({ id: c.id, line: { title: c.title, done: !!c.done } }))
		);
		const plan = planLines(before, items, sameChecklistLine, checklistKey);
		const moved = plan.order.length !== before.length || plan.order.some((id, i) => id !== before[i].id);
		for (const e of plan.edits) {
			writes.push({
				sql: 'UPDATE meeting_checklist SET title = COALESCE(?, title), done = COALESCE(?, done) WHERE id = ? AND meeting_id = ?',
				params: [e.to.title !== e.from.title ? e.to.title.slice(0, 300) : null, e.to.done !== e.from.done ? Number(e.to.done) : null, e.id, meetingId]
			});
		}
		for (const id of plan.removed) writes.push({ sql: 'DELETE FROM meeting_checklist WHERE id = ? AND meeting_id = ?', params: [id, meetingId] });
		if (moved || plan.edits.length) {
			// The list follows the order of the lines.
			plan.order.forEach((id, i) => {
				if (id !== null) return void writes.push({ sql: 'UPDATE meeting_checklist SET sort = ? WHERE id = ? AND meeting_id = ?', params: [i + 1, id, meetingId] });
				const line = items[i];
				writes.push({
					sql: 'INSERT INTO meeting_checklist (meeting_id, title, done, sort, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
					params: [meetingId, line.title.slice(0, 300), Number(line.done), i + 1, viewerId, now]
				});
			});
		}
	}

	const lines = doc.decisions ?? (base ? [] : null);
	if (lines) {
		const before = opening(
			base?.decisions,
			opened?.decisionIds,
			input.decisions.map((d) => ({ id: d.id, line: { question: d.question, summary: d.summary } }))
		);
		const plan = planLines(before, lines, sameDecisionLine, decisionKey);
		const stored = new Map(input.decisions.map((d) => [d.id, d]));
		const added = [...plan.added];
		for (const e of plan.edits) {
			const row = stored.get(e.id);
			// Its record was removed while the editor was open: the edited line is a new decision.
			if (!row) {
				added.push(e.to);
				continue;
			}
			const question = (e.to.question !== e.from.question ? e.to.question : row.question).slice(0, 2000);
			const summary = (e.to.summary !== e.from.summary ? e.to.summary : row.summary).slice(0, 2000);
			// Writing the decision for the first time is when it is made; clearing it makes the question open again.
			const decidedBy = !summary ? null : !row.summary ? viewerId : row.decided_by;
			writes.push({ sql: 'UPDATE meeting_decisions SET question = ?, summary = ?, decided_by = ? WHERE id = ? AND meeting_id = ?', params: [question, summary, decidedBy, e.id, meetingId] });
		}
		for (const d of added) {
			writes.push({
				sql: "INSERT INTO meeting_decisions (meeting_id, question, summary, kb_slug, kb_title, decided_by, created_at) VALUES (?, ?, ?, '', '', ?, ?)",
				params: [meetingId, d.question.slice(0, 2000), d.summary.slice(0, 2000), d.summary ? viewerId : null, now]
			});
		}
		for (const id of plan.removed) writes.push({ sql: 'DELETE FROM meeting_decisions WHERE id = ? AND meeting_id = ?', params: [id, meetingId] });
	}
	return { agenda, writes };
}
