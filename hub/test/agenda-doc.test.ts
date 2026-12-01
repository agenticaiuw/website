import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { agendaDocument, checklistKey, parseAgendaDocument, planLines, sameChecklistLine } from '../src/lib/agenda-doc.ts';
import { agendaWrites, type ChecklistRow, type DecisionRow, type Opened } from '../src/lib/server/meeting-agenda.ts';

test('the agenda, checklist and decisions read as one text and back', () => {
	const text = agendaDocument(
		'Go over feedback.\n\n- Winter plans',
		[
			{ title: 'Book the room', done: false },
			{ title: 'Bring the laptop', done: true }
		],
		[
			{ question: 'Which day?', summary: 'Thursday' },
			{ question: 'Order parts?', summary: '' },
			{ question: '', summary: 'Meet on Sundays' }
		]
	);
	assert.equal(
		text,
		'Go over feedback.\n\n- Winter plans\n\n## Checklist\n- [ ] Book the room\n- [x] Bring the laptop\n\n## Decisions\n- Which day? → Thursday\n- Order parts?\n- → Meet on Sundays\n'
	);
	assert.deepEqual(parseAgendaDocument(text), {
		agenda: 'Go over feedback.\n\n- Winter plans',
		checklist: [
			{ title: 'Book the room', done: false },
			{ title: 'Bring the laptop', done: true }
		],
		decisions: [
			{ question: 'Which day?', summary: 'Thursday' },
			{ question: 'Order parts?', summary: '' },
			{ question: '', summary: 'Meet on Sundays' }
		]
	});
	// With nothing written yet, both headings are still there to type under.
	assert.equal(agendaDocument('', [], []), '## Checklist\n\n## Decisions\n');
});

test('lines typed plainly under the headings count, and other text stays agenda', () => {
	const doc = parseAgendaDocument('Intro\n\nChecklist:\nBook the room\n1. Bring snacks\n* [X] Print sign-in\n\n**Decisions**\nWhich day? -> Thursday\n\n## Notes\nKeep this\n');
	assert.deepEqual(doc.checklist, [
		{ title: 'Book the room', done: false },
		{ title: 'Bring snacks', done: false },
		{ title: 'Print sign-in', done: true }
	]);
	assert.deepEqual(doc.decisions, [{ question: 'Which day?', summary: 'Thursday' }]);
	assert.equal(doc.agenda, 'Intro\n\n## Notes\nKeep this');
	// A text with no headings says nothing about the lists.
	assert.deepEqual(parseAgendaDocument('- Decisions we still owe people\n- Checklist review'), { agenda: '- Decisions we still owe people\n- Checklist review', checklist: null, decisions: null });
});

test('a save changes only the lines that were changed', () => {
	const before = [
		{ id: 1, line: { title: 'A', done: false } },
		{ id: 2, line: { title: 'B', done: false } },
		{ id: 3, line: { title: 'C', done: true } }
	];
	const plan = planLines(before, [{ title: 'A', done: false }, { title: 'B better', done: true }, { title: 'C', done: true }, { title: 'D', done: false }], sameChecklistLine, checklistKey);
	assert.deepEqual(plan.edits, [{ id: 2, from: { title: 'B', done: false }, to: { title: 'B better', done: true } }]);
	assert.deepEqual(plan.added, [{ title: 'D', done: false }]);
	assert.deepEqual(plan.removed, []);
	assert.deepEqual(plan.order, [1, 2, 3, null]);
	assert.deepEqual(planLines(before, [{ title: 'C', done: true }], sameChecklistLine, checklistKey), { edits: [], added: [], removed: [1, 2], order: [3] });
	// A line that moved and was ticked is still its own record; the new line above it is new.
	const moved = planLines(before, [{ title: 'New', done: false }, { title: 'B', done: true }, { title: 'A', done: false }, { title: 'C', done: true }], sameChecklistLine, checklistKey);
	assert.deepEqual(moved.edits, [{ id: 2, from: { title: 'B', done: false }, to: { title: 'B', done: true } }]);
	assert.deepEqual(moved.order, [null, 2, 1, 3]);
});

/** A meeting with a checklist and decisions in a real database, and the save run against it. */
function meeting() {
	const db = new DatabaseSync(':memory:');
	db.exec(`CREATE TABLE meetings (id INTEGER PRIMARY KEY, agenda TEXT NOT NULL DEFAULT '');
		CREATE TABLE meeting_agenda (id INTEGER PRIMARY KEY, meeting_id INTEGER, removed INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE meeting_checklist (id INTEGER PRIMARY KEY, meeting_id INTEGER, title TEXT, done INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT);
		CREATE TABLE meeting_decisions (id INTEGER PRIMARY KEY, meeting_id INTEGER, question TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', kb_slug TEXT NOT NULL DEFAULT '', kb_title TEXT NOT NULL DEFAULT '', decided_by INTEGER, created_at TEXT);
		INSERT INTO meetings (id, agenda) VALUES (7, 'Old agenda');
		INSERT INTO meeting_checklist (id, meeting_id, title, done, sort, created_by) VALUES (1, 7, 'Book the room', 0, 1, 2), (2, 7, 'Bring the laptop', 0, 2, 2);
		INSERT INTO meeting_decisions (id, meeting_id, question, summary, kb_slug, decided_by) VALUES (1, 7, 'Which day?', '', 'guide', NULL), (2, 7, 'Order parts?', '', '', NULL);`);
	const checklist = () => db.prepare('SELECT id, title, done FROM meeting_checklist WHERE meeting_id = 7 ORDER BY sort, id').all() as ChecklistRow[];
	const decisions = () => db.prepare("SELECT id, question, summary, decided_by FROM meeting_decisions WHERE meeting_id = 7 ORDER BY summary != '', id").all() as DecisionRow[];
	const text = () => agendaDocument((db.prepare('SELECT agenda FROM meetings WHERE id = 7').get() as { agenda: string }).agenda, checklist().map((c) => ({ title: c.title, done: !!c.done })), decisions());
	const open = (): Opened => ({ base: text(), checklistIds: checklist().map((c) => c.id), decisionIds: decisions().map((d) => d.id) });
	const save = (saved: string, opened?: Opened) => {
		for (const w of agendaWrites({ meetingId: 7, viewerId: 5, text: saved, opened, checklist: checklist(), decisions: decisions(), now: '2026-12-01T00:00:00.000Z' }).writes) db.prepare(w.sql).run(...w.params);
	};
	return { db, checklist, decisions, text, open, save };
}

test('saving the text writes the agenda, checklist items and decisions', () => {
	const m = meeting();
	const opened = m.open();
	assert.equal(opened.base, 'Old agenda\n\n## Checklist\n- [ ] Book the room\n- [ ] Bring the laptop\n\n## Decisions\n- Which day?\n- Order parts?\n');
	m.save('New agenda\n\n## Checklist\n- [ ] Print sign-in\n- [x] Book the room\n\n## Decisions\n- Which day? → Thursday\n- Order parts?\n- Who brings snacks?\n', opened);
	assert.equal(m.text(), 'New agenda\n\n## Checklist\n- [ ] Print sign-in\n- [x] Book the room\n\n## Decisions\n- Order parts?\n- Who brings snacks?\n- Which day? → Thursday\n');
	// The same records were kept: the ticked item is still item 1, and the decision keeps its Knowledge base link.
	assert.deepEqual(m.checklist().map((c) => c.id), [2, 1]);
	assert.deepEqual(m.checklist().map((c) => c.title), ['Print sign-in', 'Book the room']);
	assert.deepEqual({ ...m.db.prepare('SELECT id, kb_slug, decided_by FROM meeting_decisions WHERE id = 1').get() }, { id: 1, kb_slug: 'guide', decided_by: 5 });
});

test('a tick or a decision made while the editor was open is kept', () => {
	const m = meeting();
	const opened = m.open();
	m.db.exec("UPDATE meeting_checklist SET done = 1 WHERE id = 2; UPDATE meeting_decisions SET summary = 'Thursday', decided_by = 9 WHERE id = 1; INSERT INTO meeting_checklist (id, meeting_id, title, sort) VALUES (3, 7, 'Added meanwhile', 3)");
	// Only the agenda's own text was changed in the editor.
	m.save(opened.base.replace('Old agenda', 'Changed agenda'), opened);
	assert.equal(m.text(), 'Changed agenda\n\n## Checklist\n- [ ] Book the room\n- [x] Bring the laptop\n- [ ] Added meanwhile\n\n## Decisions\n- Order parts?\n- Which day? → Thursday\n');
	assert.equal((m.db.prepare('SELECT decided_by FROM meeting_decisions WHERE id = 1').get() as { decided_by: number }).decided_by, 9);
});

test('deleting a heading in the editor clears its list; text without headings leaves the lists alone', () => {
	const m = meeting();
	m.save('Just the agenda');
	assert.equal(m.checklist().length, 2);
	assert.equal(m.decisions().length, 2);
	m.save('Just the agenda\n\n## Decisions\n- Which day?\n', m.open());
	assert.equal(m.checklist().length, 0);
	assert.deepEqual(m.decisions().map((d) => d.question), ['Which day?']);
	// Without the editor's opening text, a heading that is there makes its list match.
	m.save('Agenda\n\n## Checklist\n- One\n- [x] Two');
	assert.deepEqual(m.checklist().map((c) => [c.title, c.done]), [['One', 0], ['Two', 1]]);
	assert.deepEqual(m.decisions().map((d) => d.question), ['Which day?']);
});
