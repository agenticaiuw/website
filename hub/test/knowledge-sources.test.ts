import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { referencedSources } from '../src/lib/knowledge-sources.ts';
import { factText, repeatedSource } from '../src/lib/server/knowledge-duplicates.ts';
import { SECTIONS } from '../src/lib/server/site/schema.ts';

test('the directory and individual social links point to the same knowledge-base source', () => {
	const links = {title:'Social links and contact',href:'/handbook/outreach#links'};
	const club = {title:'Club basics',href:'/handbook/name-and-look#club'};
	const sources = {links, club};
	assert.deepEqual(referencedSources('{{social:Discord}} {{social_channels}}',sources),[links]);
	assert.deepEqual(referencedSources('{{club}} founded {{founded}}',sources),[club]);
});

test('fact matching counts repeated external destinations and sentences, skipping source links and labels', () => {
	const sentence = 'The membership survey closes on the last Friday in November.';
	const facts = factText({a:sentence,b:[sentence,'https://example.org/path/','[Source](/handbook/meeting)','Title','{{social_channels}}']});
	assert.equal(facts.size,2);
	assert.equal(facts.get('the membership survey closes on the last friday in november'),2);
	assert.equal(facts.get('https://example.org/path'),1);
});

test('repeatedSource with ignoreTeamId handles retired project-teams and global latest teams revisions across team pages', async () => {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`
		CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE kb_pages (id INTEGER PRIMARY KEY, slug TEXT NOT NULL, title TEXT NOT NULL, team_id INTEGER, audience TEXT NOT NULL DEFAULT 'members', removed_at TEXT NOT NULL DEFAULT '');
		CREATE TABLE kb_website_fields (section TEXT PRIMARY KEY, page_id INTEGER NOT NULL REFERENCES kb_pages(id));
		CREATE TABLE kb_revisions (id INTEGER PRIMARY KEY, page_id INTEGER NOT NULL, public_key TEXT, public_version INTEGER, social_post_id INTEGER, body TEXT NOT NULL, edited_by INTEGER, note TEXT NOT NULL DEFAULT '', restored_public_version INTEGER);
		CREATE VIEW site_content_versions AS SELECT public_version AS id, public_key AS section, body AS data, edited_by, note, restored_public_version AS restored_from FROM kb_revisions WHERE public_key IS NOT NULL;
		INSERT INTO teams VALUES (2, 'Hardware', 'project', 0), (9, 'Automation', 'project', 0);
		INSERT INTO kb_pages VALUES
			(1, 'project-teams', 'Project teams', NULL, 'members', '2026-11-28T00:00:00.000Z'),
			(2, 'hardware', 'Hardware', 2, 'members', ''),
			(3, 'automation', 'Automation', 9, 'members', '');
	`);
	const oldHwLine = 'An outdated hardware sentence that was later replaced on the website.';
	const retiredFaqLine = 'An AI agent does not just answer questions, it performs the actual work for you.';
	const hwLine = 'Build a screenless wearable device as a much more convenient physical form of interacting with agents.';
	const autoLine = 'Let agents use your computer, phone and browser the way you do.';
	// Revision 1 (older) was saved on retired project-teams with oldHwLine
	sql.prepare(`INSERT INTO kb_revisions (id, page_id, public_key, public_version, social_post_id, body) VALUES (1, 1, 'teams', 1, NULL, ?)`).run(
		JSON.stringify({
			items: [
				{ k: 'hardware', team: 2, line: oldHwLine, goals: [], code: [] },
				{ k: 'automation', team: 9, line: autoLine, goals: [], code: [] }
			]
		})
	);
	// Revision 2 (latest) was saved on Hardware's page with updated hwLine
	sql.prepare(`INSERT INTO kb_revisions (id, page_id, public_key, public_version, social_post_id, body) VALUES (2, 2, 'teams', 2, NULL, ?)`).run(
		JSON.stringify({
			items: [
				{ k: 'hardware', team: 2, line: hwLine, goals: [], code: [] },
				{ k: 'automation', team: 9, line: autoLine, goals: [], code: [] }
			]
		})
	);
	sql.prepare(`INSERT INTO kb_revisions (id, page_id, public_key, public_version, social_post_id, body) VALUES (3, 3, NULL, NULL, NULL, ?)`).run(autoLine);
	// Retired FAQ revision (not present in kb_website_fields)
	sql.prepare(`INSERT INTO kb_revisions (id, page_id, public_key, public_version, social_post_id, body) VALUES (4, 1, 'faq', 3, NULL, ?)`).run(
		JSON.stringify({ items: [{ q: 'What is agentic AI?', a: retiredFaqLine }] })
	);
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
		}
	} as unknown as D1Database;

	// Automation's own .md doc can share text with Automation's website entry when ignoreTeamId = 9
	assert.equal(await repeatedSource(db, 'automation', null, '', autoLine, true, { ignoreTeamId: 9 }), null);
	// Stale revision 1 on retired project-teams must NOT trigger a duplicate match
	assert.equal(await repeatedSource(db, 'automation', null, '', oldHwLine, true, { ignoreTeamId: 9 }), null);
	// Retired FAQ revision must NOT trigger a duplicate match
	assert.equal(await repeatedSource(db, 'automation', null, '', retiredFaqLine, true, { ignoreTeamId: 9 }), null);
	// Automation's .md doc STILL flags duplicating Hardware's current website entry (pointing to /teams, not dead project-teams)
	const dup = await repeatedSource(db, 'automation', null, '', hwLine, true, { ignoreTeamId: 9 });
	assert.ok(dup);
	assert.equal(dup.title, 'the Teams website page');
	assert.equal(dup.href, '/teams');
	// Updating Automation's website entry from /handbook/automation does not collide with Automation's own .md doc or the prior teams revision on page 2
	assert.equal(
		await repeatedSource(db, 'automation', 'teams', { items: [] }, { items: [{ k: 'automation', team: 9, line: autoLine }] }, true, { ignoreTeamId: 9 }),
		null
	);

	// Verify the exact INSERT ... SELECT ... WHERE query used by saveSection works without kb_website_fields
	const inserted = sql
		.prepare(
			`INSERT INTO kb_revisions(page_id,public_key,public_version,body,edited_by,note,restored_public_version)
			 SELECT ?,?,(SELECT coalesce(max(public_version),0)+1 FROM kb_revisions),?,?,?,?
			 WHERE (SELECT max(id) FROM site_content_versions WHERE section = ?) IS ?
			 RETURNING public_version AS id`
		)
		.get(3, 'teams', JSON.stringify({ items: [] }), 1, 'Saved from Automation', null, 'teams', 2) as { id: number } | undefined;
	assert.equal(inserted?.id, 4);
	// Stale base (2 instead of 3) must insert 0 rows
	const stale = sql
		.prepare(
			`INSERT INTO kb_revisions(page_id,public_key,public_version,body,edited_by,note,restored_public_version)
			 SELECT ?,?,(SELECT coalesce(max(public_version),0)+1 FROM kb_revisions),?,?,?,?
			 WHERE (SELECT max(id) FROM site_content_versions WHERE section = ?) IS ?
			 RETURNING public_version AS id`
		)
		.get(3, 'teams', JSON.stringify({ items: [] }), 1, 'Stale write', null, 'teams', 2);
	assert.equal(stale, undefined);

	// Teams schema defines shared copy fields and items fields
	const teamsSection = SECTIONS.find((s) => s.key === 'teams')!;
	assert.deepEqual(
		teamsSection.fields.filter((f) => f.k !== 'items').map((f) => f.k),
		['label', 'heading', 'lede', 'goalsLabel', 'codeLabel']
	);
	const itemsField = teamsSection.fields.find((f) => f.k === 'items');
	assert.ok(itemsField && itemsField.t === 'list');
	assert.deepEqual(
		itemsField.fields.map((f) => f.k),
		['k', 'team', 'line', 'goals', 'code']
	);
});
