/**
 * A meeting's agenda, checklist and decisions are written and edited as one text: the agenda's own
 * Markdown, then a Checklist heading with a line per item and a Decisions heading with a line per
 * decision. Each checklist item and decision is still stored as its own record; this turns the
 * records into that text and the text back into lines.
 */
export type ChecklistLine = { title: string; done: boolean };
export type DecisionLine = { question: string; summary: string };

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();

export const checklistLine = (item: ChecklistLine) => `- [${item.done ? 'x' : ' '}] ${oneLine(item.title)}`;

/** The question, then an arrow and what was decided once there is an answer. */
export function decisionLine(d: DecisionLine) {
	const question = oneLine(d.question);
	const summary = oneLine(d.summary);
	return `- ${[question, summary && `→ ${summary}`].filter(Boolean).join(' ')}`;
}

/** The whole text as the editor opens it. Both headings are always there, so it is clear where a line goes. */
export function agendaDocument(agenda: string, checklist: ChecklistLine[], decisions: DecisionLine[]) {
	const parts = [agenda.trim(), ['## Checklist', ...checklist.map(checklistLine)].join('\n'), ['## Decisions', ...decisions.map(decisionLine)].join('\n')];
	return `${parts.filter(Boolean).join('\n\n')}\n`;
}

// "Checklist" or "Decisions" alone on a line, as a heading or just the word.
const SECTION = /^\s{0,3}(?:#{1,6}\s*)?(?:\*\*|__)?(checklist|decisions)(?:\*\*|__)?\s*:?\s*$/i;
const HEADING = /^\s{0,3}#{1,6}\s/;
const MARKER = /^\s*(?:[-*+•]|\d+[.)])\s+/;
const BOX = /^\[([ xX]?)\]\s*/;
const ARROW = /\s*(?:→|->|=>)\s*/;

/**
 * Reads that text back. Every line under Checklist is an item (ticked when written `[x]`), every line
 * under Decisions is a decision (`question → what was decided`), and the rest is the agenda's own text.
 * A list that is null had no heading in the text at all.
 */
export function parseAgendaDocument(text: string) {
	const agenda: string[] = [];
	let checklist: ChecklistLine[] | null = null;
	let decisions: DecisionLine[] | null = null;
	let section: 'checklist' | 'decisions' | null = null;
	for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
		const head = SECTION.exec(raw);
		if (head) {
			section = head[1].toLowerCase() as 'checklist' | 'decisions';
			if (section === 'checklist') checklist ??= [];
			else decisions ??= [];
			continue;
		}
		// Any other heading ends the list and goes back to the agenda's own text.
		if (section && HEADING.test(raw)) section = null;
		if (!section) {
			agenda.push(raw);
			continue;
		}
		let line = raw.replace(MARKER, '').trim();
		const box = BOX.exec(line);
		if (box) line = line.slice(box[0].length).trim();
		if (!line) continue;
		if (section === 'checklist') {
			checklist!.push({ title: line, done: box?.[1].toLowerCase() === 'x' });
			continue;
		}
		const arrow = ARROW.exec(line);
		const question = arrow ? line.slice(0, arrow.index).trim() : line;
		const summary = arrow ? line.slice(arrow.index + arrow[0].length).trim() : '';
		if (question || summary) decisions!.push({ question, summary });
	}
	return { agenda: agenda.join('\n').trim(), checklist, decisions };
}

export const sameChecklistLine = (a: ChecklistLine, b: ChecklistLine) => oneLine(a.title) === oneLine(b.title) && a.done === b.done;
export const sameDecisionLine = (a: DecisionLine, b: DecisionLine) => oneLine(a.question) === oneLine(b.question) && oneLine(a.summary) === oneLine(b.summary);

/** What tells a line apart from the others in its list when the rest of it changed: the item's text, or the decision's question. */
export const checklistKey = (item: ChecklistLine) => oneLine(item.title);
export const decisionKey = (d: DecisionLine) => oneLine(d.question) || oneLine(d.summary);

/**
 * What saving the text changes in one list. `before` is the lines as they were when the text was opened,
 * each with its record's id; `after` is the lines being saved. A line saved as it was is left alone, so a
 * tick or a decision someone else recorded in the meantime stays. A changed line stays with its own record
 * when its `key` is still the same (an item that was ticked, a question that got its answer); the rest pair
 * up in order as edits, extra lines are new, and lines that are gone are removed. `order` is every saved
 * line's record, top to bottom (null for a new one).
 */
export function planLines<T>(before: { id: number; line: T }[], after: T[], same: (a: T, b: T) => boolean, key: (line: T) => string) {
	const taken = new Set<number>();
	const find = (line: T, fits: (a: T, b: T) => boolean) => {
		const i = before.findIndex((b, index) => !taken.has(index) && fits(b.line, line));
		if (i >= 0) taken.add(i);
		return i;
	};
	const unchanged = after.map((line) => find(line, same));
	const sameKey = after.map((line, j) => (unchanged[j] >= 0 ? -1 : find(line, (a, b) => !!key(a) && key(a) === key(b))));
	const left = before.map((_, index) => index).filter((index) => !taken.has(index));
	const edits: { id: number; from: T; to: T }[] = [];
	const added: T[] = [];
	const order: (number | null)[] = [];
	after.forEach((line, j) => {
		if (unchanged[j] >= 0) return void order.push(before[unchanged[j]].id);
		const old = sameKey[j] >= 0 ? sameKey[j] : left.shift();
		if (old === undefined) {
			added.push(line);
			return void order.push(null);
		}
		edits.push({ id: before[old].id, from: before[old].line, to: line });
		order.push(before[old].id);
	});
	return { edits, added, removed: left.map((index) => before[index].id), order };
}
