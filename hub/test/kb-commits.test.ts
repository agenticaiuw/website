import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { diffHunks, diffLines } from '../src/lib/site.ts';
import { commitLog, commitRevision } from '../src/lib/server/knowledge.ts';

function fakeDb() {
	const sql = new DatabaseSync(':memory:');
	sql.exec(`CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
		INSERT INTO members VALUES (1, 'Evan Liu'), (2, 'Zahra Moosani');`);
	sql.exec(readFileSync(new URL('../migrations/0038_knowledge.sql', import.meta.url), 'utf8'));
	sql.exec(`ALTER TABLE kb_versions RENAME TO kb_revisions;
		ALTER TABLE kb_revisions ADD COLUMN public_key TEXT;
		ALTER TABLE kb_revisions ADD COLUMN social_post_id INTEGER;`);
	sql.exec(readFileSync(new URL('../migrations/0048_kb_signed_commits.sql', import.meta.url), 'utf8'));
	sql.exec(`INSERT INTO kb_pages (slug, title, area, audience, sort) VALUES ('business', 'Business', 'Teams', 'members', 10);`);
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
	};
	return { sql, db: db as unknown as D1Database };
}

test('diffLines and diffHunks compute clean line-level additions and removals', () => {
	const d = diffLines('Line 1\nOld line\nLine 3', 'Line 1\nNew line\nExtra\nLine 3');
	assert.equal(d.added, 2);
	assert.equal(d.removed, 1);
	const hunks = diffHunks(d.lines, 1);
	assert.equal(hunks.length, 1);
	assert.equal(hunks[0].lines.some((l) => l.kind === 'del' && l.text === 'Old line'), true);
	assert.equal(hunks[0].lines.some((l) => l.kind === 'add' && l.text === 'New line'), true);
});

test('KB commits chain hashes, verify HMAC signatures, and detect tampering', async () => {
	const { sql, db } = fakeDb();
	const secret = 'test-secret-key';

	sql.exec(`INSERT INTO kb_versions (page_id, body, edited_by, note) VALUES (1, 'Initial text', 1, 'Initial import')`);

	const c1 = await commitRevision(db, secret, { pageId: 1, body: 'Initial text\nSponsor tier: $5k', editedBy: 1, note: 'Add sponsor tier', expectedLatestId: 1 });
	assert.ok(c1.ok);
	const c2 = await commitRevision(db, secret, { pageId: 1, body: 'Initial text\nSponsor tier: $10k', editedBy: 2, note: 'Raised tier to $10k', expectedLatestId: c1.id });
	assert.ok(c2.ok);

	const stale = await commitRevision(db, secret, { pageId: 1, body: 'Conflict', editedBy: 1, note: 'Stale', expectedLatestId: c1.id });
	assert.deepEqual(stale, { ok: false, reason: 'stale' });

	const log = await commitLog(db, secret, 1);
	assert.equal(log.length, 3);
	assert.equal(log[0].status, 'verified');
	assert.equal(log[0].name, 'Zahra Moosani');
	assert.equal(log[0].parentHash, c1.commitHash);
	assert.equal(log[0].added, 1);
	assert.equal(log[0].removed, 1);
	assert.equal(log[1].status, 'verified');
	assert.equal(log[1].parentHash, '');
	assert.equal(log[2].status, 'legacy');

	sql.exec(`UPDATE kb_revisions SET body = 'Tampered body' WHERE id = ${c2.id}`);
	assert.equal((await commitLog(db, secret, 1))[0].status, 'invalid');
});
