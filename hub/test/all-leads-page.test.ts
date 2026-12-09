import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { ALL_LEADS_SLUG, allLeadsRoster, onAllLeads } from '../src/lib/server/teams.ts';
import { availableTools, handleMcpMessage } from '../src/lib/server/mcp.ts';
import type { Env, Viewer } from '../src/lib/types.ts';

const migration = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');

/** Just enough of D1 over an in-memory SQLite for these queries. */
function fakeD1(sql: DatabaseSync) {
	const db = {
		prepare: (q: string) => {
			let params: unknown[] = [];
			const stmt = {
				bind: (...p: unknown[]) => ((params = p), stmt),
				all: async () => ({ results: sql.prepare(q).all(...(params as never[])) }),
				first: async () => sql.prepare(q).get(...(params as never[])) ?? null
			};
			return stmt;
		}
	};
	return db as unknown as D1Database;
}

test('the All Leads roster is the execs and everyone marked Lead on an active team, and follows the marks', async () => {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`CREATE TABLE members(id INTEGER PRIMARY KEY, name TEXT, active INTEGER, role TEXT, available_hours INTEGER);
		CREATE TABLE teams(id INTEGER PRIMARY KEY, name TEXT, archived INTEGER, kind TEXT);
		CREATE TABLE team_members(member_id INTEGER, team_id INTEGER, is_lead INTEGER);
		CREATE TABLE meetings(id INTEGER PRIMARY KEY, kind TEXT, title TEXT);
		INSERT INTO members VALUES (1,'Zed Exec',1,'exec',15),(2,'Amy Lead',1,'member',5),(3,'Bo Member',1,'member',NULL),
			(4,'Old Lead',0,'member',NULL),(5,'Cy Archived',1,'member',NULL),(6,'Di Two',1,'member',NULL);
		INSERT INTO teams VALUES (1,'Exec Board',0,'exec'),(2,'Hardware',0,'project'),(3,'Retired',1,'project'),(4,'Automation',0,'project');
		INSERT INTO team_members VALUES (1,1,0),(1,2,0),(2,2,1),(3,2,0),(4,2,1),(5,3,1),(6,2,1),(6,4,1);`);
	sql.exec(migration('0040_all_lead_meetings.sql'));
	const db = fakeD1(sql);

	const roster = await allLeadsRoster(db);
	// Execs first, then leads by name; someone inactive or leading only an archived team is not on it.
	assert.deepEqual(roster.map((m) => [m.name, m.role, m.leads]), [
		['Zed Exec', 'exec', ''],
		['Amy Lead', 'member', 'Hardware'],
		['Di Two', 'member', 'Automation, Hardware']
	]);
	assert.equal(roster[1].available_hours, 5);

	assert.equal(await onAllLeads(db, { id: 1, role: 'exec' }), true);
	assert.equal(await onAllLeads(db, { id: 2, role: 'member' }), true);
	assert.equal(await onAllLeads(db, { id: 3, role: 'member' }), false);
	assert.equal(await onAllLeads(db, { id: 5, role: 'member' }), false);

	// Marking someone Lead puts them on it; unmarking takes them off. Nothing else is kept in step by hand.
	sql.exec('UPDATE team_members SET is_lead = 1 WHERE member_id = 3; UPDATE team_members SET is_lead = 0 WHERE member_id = 2');
	assert.equal(await onAllLeads(db, { id: 3, role: 'member' }), true);
	assert.equal(await onAllLeads(db, { id: 2, role: 'member' }), false);
	sql.close();
});

test('migration 0074 adds the All Leads document once, with the expectations as given', () => {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`CREATE TABLE kb_pages(id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT, area TEXT, team_id INTEGER, audience TEXT, sort INTEGER, removed_at TEXT NOT NULL DEFAULT '');
		CREATE TABLE kb_revisions(id INTEGER PRIMARY KEY AUTOINCREMENT, page_id INTEGER, body TEXT, edited_by INTEGER, note TEXT, public_key TEXT, social_post_id INTEGER);
		CREATE VIEW kb_versions AS SELECT * FROM kb_revisions WHERE public_key IS NULL AND social_post_id IS NULL;
		INSERT INTO kb_pages (slug, title, area, team_id, audience, sort) VALUES ('exec-board', 'Exec Board', 'Operations & governance', 1, 'execs', 150);`);
	sql.exec(migration('0074_all_leads_page.sql'));
	const page = sql.prepare('SELECT * FROM kb_pages WHERE slug = ?').get(ALL_LEADS_SLUG) as { id: number; title: string; area: string; audience: string; team_id: number | null; sort: number };
	assert.deepEqual([page.title, page.area, page.audience, page.team_id, page.sort], ['All Leads', 'Operations & governance', 'members', null, 151]);
	const body = () => sql.prepare('SELECT body FROM kb_versions WHERE page_id = ? ORDER BY id').all(page.id).map((r) => r.body);
	assert.deepEqual(body(), ['- Leads commit at least 5 hours a week.\n- Execs commit 15 hours a week.']);
	// Running it again, or after someone edited the page, writes nothing.
	sql.prepare("INSERT INTO kb_revisions (page_id, body, note) VALUES (?, 'edited', '')").run(page.id);
	sql.exec(migration('0074_all_leads_page.sql'));
	assert.equal(body().length, 2);
	assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM kb_pages').get()?.n, 2);
	sql.close();
});

test('get_all_leads (MCP) gives leads and execs the roster, the next all-lead meetings and the document; others are refused', async () => {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`CREATE TABLE members(id INTEGER PRIMARY KEY, name TEXT, active INTEGER, role TEXT, available_hours INTEGER);
		CREATE TABLE teams(id INTEGER PRIMARY KEY, name TEXT, archived INTEGER, kind TEXT);
		CREATE TABLE team_members(member_id INTEGER, team_id INTEGER, is_lead INTEGER);
		CREATE TABLE meetings(id INTEGER PRIMARY KEY, kind TEXT, title TEXT, date TEXT, time TEXT, location TEXT);
		INSERT INTO members VALUES (1,'Zed Exec',1,'exec',15),(2,'Amy Lead',1,'member',5),(3,'Bo Member',1,'member',NULL);
		INSERT INTO teams VALUES (1,'Exec Board',0,'exec'),(2,'Hardware',0,'project');
		INSERT INTO team_members VALUES (1,1,0),(2,2,1),(3,2,0);`);
	sql.exec(migration('0040_all_lead_meetings.sql'));
	sql.exec(`INSERT INTO meetings (id, kind, title, date, time, location, all_leads) VALUES
		(1,'meeting','All-Lead Meeting','2020-01-05','16:00','WEH',1),(2,'meeting','All-Lead Meeting','2999-01-05','16:00','WEH',1),(3,'meeting','Hardware','2999-01-06','14:00','WEH',0)`);
	const env = { DB: fakeD1(sql), APP_URL: 'https://hub.test', TIMEZONE: 'America/Chicago' } as unknown as Env;
	const viewer = (id: number, role: 'exec' | 'member') => ({ id, role, teamIds: new Set<number>(), leadOf: new Set<number>() }) as unknown as Viewer;
	const call = async (v: Viewer) =>
		(await handleMcpMessage(env, v, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_all_leads', arguments: {} } }))?.result as {
			isError?: boolean;
			content: { text: string }[];
			structuredContent: { url: string; document: { slug: string }; members: { name: string; leads: string[]; weekly_hours: number | null }[]; upcoming_meetings: { id: number; url: string }[] };
		};
	assert.ok(availableTools(viewer(2, 'member')).some((t) => t.name === 'get_all_leads'));

	const out = (await call(viewer(2, 'member'))).structuredContent;
	assert.equal(out.url, 'https://hub.test/teams/leads');
	assert.equal(out.document.slug, ALL_LEADS_SLUG);
	assert.deepEqual(out.members.map((m) => [m.name, m.leads, m.weekly_hours]), [['Zed Exec', [], 15], ['Amy Lead', ['Hardware'], 5]]);
	// Only all-lead meetings that are still to come.
	assert.deepEqual(out.upcoming_meetings.map((m) => [m.id, m.url]), [[2, 'https://hub.test/meetings/2']]);
	const refused = await call(viewer(3, 'member'));
	assert.equal(refused.isError, true);
	assert.match(refused.content[0].text, /Only leads and execs/);
	sql.close();
});
