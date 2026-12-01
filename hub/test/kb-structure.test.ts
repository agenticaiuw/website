import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import {
	applySectionOverrides,
	applyStructureJson,
	buildStructureDocument,
	loadKbConfig,
	structureCommitLog
} from '../src/lib/server/kb-structure.ts';
import { SECTIONS } from '../src/lib/server/site/schema.ts';

function fakeDb() {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
		INSERT INTO members VALUES (1, 'Evan Liu'), (2, 'Joslyn DeGuzman');`);
	sql.exec(readFileSync(new URL('../migrations/0038_knowledge.sql', import.meta.url), 'utf8'));
	sql.exec(`ALTER TABLE kb_pages ADD COLUMN publish_faq INTEGER NOT NULL DEFAULT 0;
		CREATE TABLE kb_website_fields (section TEXT PRIMARY KEY, page_id INTEGER NOT NULL REFERENCES kb_pages(id));`);
	sql.exec(readFileSync(new URL('../migrations/0049_kb_structure.sql', import.meta.url), 'utf8'));
	sql.exec('CREATE TABLE kb_revisions (id INTEGER PRIMARY KEY);');
	sql.exec(readFileSync(new URL('../migrations/0050_passkeys.sql', import.meta.url), 'utf8'));
	sql.exec(`INSERT INTO kb_pages (id, slug, title, area, audience, sort) VALUES
		(1, 'what-we-are', 'What we are', 'The club', 'members', 10),
		(2, 'name-and-look', 'Name and look', 'The club', 'members', 20),
		(3, 'meetings', 'Meetings', 'How we work', 'members', 30);
		INSERT INTO kb_website_fields (section, page_id, sort) VALUES ('vision', 1, 10), ('club', 2, 10);`);

	const db = {
		prepare: (q: string) => {
			let params: unknown[] = [];
			const stmt = {
				bind: (...p: unknown[]) => ((params = p), stmt),
				all: async () => ({ results: sql.prepare(q).all(...(params as never[])) }),
				first: async () => sql.prepare(q).get(...(params as never[])) ?? null,
				run: async () => ({ meta: { last_row_id: Number(sql.prepare(q).run(...(params as never[])).lastInsertRowid) } })
			};
			return stmt;
		},
		batch: async (stmts: { run: () => Promise<unknown> }[]) => {
			const out = [];
			for (const s of stmts) out.push(await s.run());
			return out;
		}
	};
	return { sql, db: db as unknown as D1Database };
}

test('admin can edit terminology, rename sections/pages/blocks/fields, reorder, move blocks, and create pages via JSON with signed commits', async () => {
	const { db } = fakeDb();
	const secret = 'kb-struct-secret';

	const initial = await buildStructureDocument(db);
	assert.equal(initial.terminology.sectionLabel, 'Section');
	assert.equal(initial.sections.length, 2);
	assert.equal(initial.sections[0].name, 'The club');
	assert.equal(initial.sections[0].pages[0].blocks[0].key, 'vision');

	// Rename layers, sections, pages, blocks, and field labels; move 'club' block to page 1; add a new page
	const next = structuredClone(initial);
	next.terminology.sectionLabel = 'Category';
	next.terminology.blockLabel = 'Card';
	next.sections.reverse(); // Put 'How we work' before 'The club'
	const clubSec = next.sections.find((s) => s.name === 'The club')!;
	clubSec.name = 'Club Identity';
	clubSec.description = 'Core identity, mission, and branding.';
	clubSec.pages[0].title = 'Who we are';
	const clubBlock = clubSec.pages[1].blocks.pop()!;
	clubBlock.title = 'Brand essentials';
	clubBlock.fields.find((f) => f.k === 'motto')!.label = 'Club tagline';
	clubSec.pages[0].blocks.push(clubBlock);
	clubSec.pages.push({
		slug: 'brand-guidelines',
		title: 'Brand guidelines',
		audience: 'members',
		blocks: []
	});

	const r1 = await applyStructureJson(db, secret, { id: 1 }, JSON.stringify(next, null, 2), 'Reorganized club sections and renamed labels');
	assert.equal(r1.ok, true);

	const rebuilt = await buildStructureDocument(db);
	assert.equal(rebuilt.terminology.sectionLabel, 'Category');
	assert.equal(rebuilt.terminology.blockLabel, 'Card');
	assert.equal(rebuilt.sections[0].name, 'How we work');
	assert.equal(rebuilt.sections[1].name, 'Club Identity');
	assert.equal(rebuilt.sections[1].description, 'Core identity, mission, and branding.');
	assert.equal(rebuilt.sections[1].pages[0].title, 'Who we are');
	assert.deepEqual(
		rebuilt.sections[1].pages[0].blocks.map((b) => b.key),
		['vision', 'club']
	);
	assert.equal(rebuilt.sections[1].pages[0].blocks[1].title, 'Brand essentials');
	assert.equal(rebuilt.sections[1].pages[2].slug, 'brand-guidelines');

	// Block & field overrides apply onto SECTIONS schema
	const cfg = await loadKbConfig(db);
	const effClub = applySectionOverrides(SECTIONS.find((s) => s.key === 'club')!, cfg);
	assert.equal(effClub.title, 'Brand essentials');
	assert.equal(effClub.fields.find((f) => f.k === 'motto')?.label, 'Club tagline');

	// Second commit chains cleanly and verifies
	const next2 = structuredClone(rebuilt);
	next2.sections[0].name = 'Operations';
	const r2 = await applyStructureJson(db, secret, { id: 2 }, JSON.stringify(next2, null, 2), 'Renamed How we work to Operations');
	assert.equal(r2.ok, true);

	const log = await structureCommitLog(db, secret);
	assert.equal(log.length, 2);
	assert.equal(log[0].status, 'verified');
	assert.equal(log[0].name, 'Joslyn DeGuzman');
	assert.equal(log[0].parentHash, r1.ok ? r1.commitHash : '');
	assert.equal(log[1].status, 'verified');
	assert.ok(log[0].added > 0 && log[0].removed > 0);
});

test('applyStructureJson rejects missing public blocks, duplicate slugs, and public blocks on execs-only pages', async () => {
	const { db } = fakeDb();
	const secret = 'kb-struct-secret';
	const initial = await buildStructureDocument(db);

	// 1. Drop required block 'club'
	const missingBlock = structuredClone(initial);
	missingBlock.sections[0].pages[1].blocks = [];
	const e1 = await applyStructureJson(db, secret, { id: 1 }, JSON.stringify(missingBlock), 'Bad drop');
	assert.equal(e1.ok, false);
	if (!e1.ok) assert.ok(e1.errors.some((m) => m.includes('club')));

	// 2. Public block on exec-only page
	const execBlock = structuredClone(initial);
	execBlock.sections[0].pages[0].audience = 'execs';
	const e2 = await applyStructureJson(db, secret, { id: 1 }, JSON.stringify(execBlock), 'Exec public block');
	assert.equal(e2.ok, false);
	if (!e2.ok) assert.ok(e2.errors.some((m) => m.includes('execs-only')));

	// 3. Reserved slug 'structure'
	const reserved = structuredClone(initial);
	reserved.sections[1].pages[0].slug = 'structure';
	const e3 = await applyStructureJson(db, secret, { id: 1 }, JSON.stringify(reserved), 'Reserved slug');
	assert.equal(e3.ok, false);
	if (!e3.ok) assert.ok(e3.errors.some((m) => m.includes('reserved')));

	// 4. Someone else saved since this editor loaded
	const e4 = await applyStructureJson(db, secret, { id: 1 }, JSON.stringify(initial), 'Stale', { base: 99 });
	assert.equal(e4.ok, false);
	if (!e4.ok) assert.equal(e4.stale, true);
});

test('team pages are the single source of truth for team names and visibility (including swaps, duplicates, and triggers)', async () => {
	const { sql, db } = fakeDb();
	const secret = 'kb-struct-secret';
	// Recreate teams with UNIQUE COLLATE NOCASE like production and seed a drifted team + archived team
	sql.exec(`DROP TABLE teams;
		CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, kind TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
		INSERT INTO teams (id, name, kind, archived) VALUES
			(1, 'Exec Board', 'exec', 0),
			(2, 'Hardware', 'project', 0),
			(7, 'Design / Product', 'project', 0),
			(4, 'Legacy Team', 'project', 1);
		INSERT INTO kb_pages (id, slug, title, area, team_id, audience, sort) VALUES
			(11, 'exec-board', 'Exec Board', 'Teams', 1, 'execs', 100),
			(12, 'hardware', 'Hardware', 'Teams', 2, 'members', 110),
			(16, 'design-product', 'Product Design', 'Teams', 7, 'members', 120),
			(22, 'team.4', 'Legacy Team', 'Teams', 4, 'members', 0);`);

	// Apply migration 0058: repairs drifted team 7 name from KB and installs sync triggers
	sql.exec(readFileSync(new URL('../migrations/0058_sync_kb_teams.sql', import.meta.url), 'utf8'));
	assert.equal((sql.prepare('SELECT name FROM teams WHERE id = 7').get() as { name: string }).name, 'Product Design');

	// Renaming a team page and changing its audience in KB updates teams.name and teams.kind
	const doc1 = await buildStructureDocument(db);
	const teamsSec1 = doc1.sections.find((s) => s.name === 'Teams')!;
	const pdPage = teamsSec1.pages.find((p) => p.teamId === 7)!;
	pdPage.title = 'Product & Design';
	pdPage.audience = 'execs';
	const r1 = await applyStructureJson(db, secret, { id: 1 }, JSON.stringify(doc1), 'Renamed team in KB');
	assert.equal(r1.ok, true);
	assert.deepEqual({ ...(sql.prepare('SELECT name, kind FROM teams WHERE id = 7').get() as object) }, { name: 'Product & Design', kind: 'exec' });

	// Swapping two team names in a single structure commit succeeds cleanly
	const doc2 = await buildStructureDocument(db);
	const teamsSec2 = doc2.sections.find((s) => s.name === 'Teams')!;
	teamsSec2.pages.find((p) => p.teamId === 2)!.title = 'Product & Design';
	teamsSec2.pages.find((p) => p.teamId === 7)!.title = 'Hardware';
	teamsSec2.pages.find((p) => p.teamId === 7)!.audience = 'members';
	const r2 = await applyStructureJson(db, secret, { id: 1 }, JSON.stringify(doc2), 'Swapped team names');
	assert.equal(r2.ok, true);
	assert.deepEqual(
		sql.prepare('SELECT id, name, kind FROM teams WHERE id IN (2, 7) ORDER BY id').all().map((r) => ({ ...(r as object) })),
		[
			{ id: 2, name: 'Product & Design', kind: 'project' },
			{ id: 7, name: 'Hardware', kind: 'project' }
		]
	);

	// Duplicate team name (including collision with an archived team) is rejected cleanly
	const doc3 = await buildStructureDocument(db);
	const teamsSec3 = doc3.sections.find((s) => s.name === 'Teams')!;
	teamsSec3.pages.find((p) => p.teamId === 7)!.title = 'legacy team';
	const r3 = await applyStructureJson(db, secret, { id: 1 }, JSON.stringify(doc3), 'Duplicate archived team name');
	assert.equal(r3.ok, false);
	if (!r3.ok) assert.ok(r3.errors.some((m) => m.includes('already used by another team')));

	// Inserting a new team auto-creates its KB page via trigger, and renaming teams syncs back to KB
	sql.exec("INSERT INTO teams (id, name, kind) VALUES (20, 'Robotics', 'project')");
	assert.deepEqual({ ...(sql.prepare('SELECT title, area, audience FROM kb_pages WHERE team_id = 20').get() as object) }, {
		title: 'Robotics',
		area: 'Teams',
		audience: 'members'
	});
	sql.exec("UPDATE teams SET name = 'Robotics Lab', kind = 'exec' WHERE id = 20");
	assert.deepEqual({ ...(sql.prepare('SELECT title, audience FROM kb_pages WHERE team_id = 20').get() as object) }, {
		title: 'Robotics Lab',
		audience: 'execs'
	});
});

