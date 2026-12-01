import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_CLUB_NEEDS_TITLE, defaultQuestions } from '../src/lib/club-needs.ts';
import { extractProfileSync, loadClubNeedsForm, parseGithubHandle, parseSurveyQuestions, parseWeeklyHours, saveClubNeedsForm } from '../src/lib/server/club-needs.ts';

function setupDb() {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL); INSERT INTO members (id, name) VALUES (1, 'Evan');`);
	sql.exec(readFileSync('migrations/0067_editable_club_needs_form.sql', 'utf8'));
	const db = {
		prepare(query: string) {
			let args: unknown[] = [];
			const stmt = {
				bind(...v: unknown[]) {
					args = v;
					return stmt;
				},
				async first<T>() {
					return (sql.prepare(query).get(...(args as never[])) as T | undefined) ?? null;
				},
				async all<T>() {
					return { results: sql.prepare(query).all(...(args as never[])) as T[] };
				},
				async run() {
					const info = sql.prepare(query).run(...(args as never[]));
					return { meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
				}
			};
			return stmt;
		}
	};
	return db as unknown as D1Database;
}

test('Club Needs Survey falls back to defaults and saves custom title, description, and questions', async () => {
	const db = setupDb();
	const initial = await loadClubNeedsForm(db);
	assert.equal(initial.title, DEFAULT_CLUB_NEEDS_TITLE);
	assert.equal(initial.questions.length, defaultQuestions.length);

	const parsed = parseSurveyQuestions([
		{ id: 'hours', label: 'Weekly hours?', long: false, required: true },
		{ id: '', label: 'Favorite tool?', long: true, required: false },
		{ id: 'hours', label: 'Duplicate id gets a fresh id', long: false, required: true },
		{ id: 'ignored', label: '   ' }
	]);
	assert.equal(parsed.length, 3);
	assert.equal(parsed[0].id, 'hours');
	assert.match(parsed[1].id, /^q[a-f0-9]{8}$/);
	assert.equal(parsed[1].long, true);
	assert.equal(parsed[1].required, false);
	assert.notEqual(parsed[2].id, 'hours');

	await saveClubNeedsForm(db, { title: 'Spring Needs Survey', description: 'Updated desc', questions: parsed }, 1);
	const loaded = await loadClubNeedsForm(db);
	assert.equal(loaded.title, 'Spring Needs Survey');
	assert.equal(loaded.description, 'Updated desc');
	assert.deepEqual(loaded.questions, parsed);
});

test('Club Needs responses parse GitHub handles and weekly hours for profile sync', () => {
	assert.equal(parseGithubHandle('https://github.com/SP-2611'), 'SP-2611');
	assert.equal(parseGithubHandle('@Arv1ndDosa'), 'Arv1ndDosa');
	assert.equal(parseGithubHandle('vemulavivan-blip'), 'vemulavivan-blip');
	assert.equal(parseGithubHandle('N/A'), null);
	assert.equal(parseGithubHandle('none'), null);

	assert.equal(parseWeeklyHours('6'), 6);
	assert.equal(parseWeeklyHours('5-10'), 7.5);
	assert.equal(parseWeeklyHours('5-7 hours per week'), 6);
	assert.equal(parseWeeklyHours('3-5 ish?'), 4);
	assert.equal(parseWeeklyHours('6-7 hours'), 6.5);
	assert.equal(parseWeeklyHours('1-2'), 1.5);
	assert.equal(parseWeeklyHours('not sure'), null);

	const synced = extractProfileSync(
		[
			{ id: 'qf36bafd5', label: 'What is your GitHub ID?' },
			{ id: 'hours', label: 'How many hours a week on average do you plan to spend in the club next semester?' }
		],
		{ qf36bafd5: 'https://github.com/SP-2611', hours: '6-7 hours' }
	);
	assert.deepEqual(synced, { github: 'SP-2611', availableHours: 6.5 });
});
