-- Reorganize Culture & principles, Fundamental pillars, and Why Join?:
-- 1. Move operational bullets (3-9) verbatim from Culture & principles into their operational pages:
--    - #3 (Consistent, in-person meetings...) -> Meetings
--    - #4 (The best arguments win...) -> Who decides
--    - #5 (People own their work...) & #9 (1:1s with a lead...) -> Lead handbook & semester handoff
--    - #7 (Clean up tech debt...) -> Technical onboarding & Hive architecture
--    - #6 (Move at lightning speed...) & #8 (Reply to club messages...) -> Operating norms
-- 2. Merge Fundamental pillars + bullets 1-2 into Culture (preserving full history).
-- 3. Rename "Why Join?" -> "How to get involved" and clear the duplicate headings (keeping the website Join block).

-- Create "Operating norms" at the top of Operations & governance.
INSERT INTO kb_pages (slug, title, area, team_id, audience, sort)
VALUES ('operating-norms', 'Operating norms', 'Operations & governance', NULL, 'members', 155)
ON CONFLICT(slug) DO NOTHING;

-- 1a. Bullet #3 -> Meetings (inserted right before the first bullet).
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	m.page_id,
	substr(m.body, 1, instr(m.body, '- **Written updates') - 1)
		|| rtrim(substr(h.body, instr(h.body, '- **Consistent, in-person meetings that people prepare for.**'), instr(h.body, '- **The best arguments win, not whoever yells the loudest.**') - instr(h.body, '- **Consistent, in-person meetings that people prepare for.**')), char(10) || char(13))
		|| char(10)
		|| substr(m.body, instr(m.body, '- **Written updates')),
	NULL,
	'Move meeting expectation from Culture & principles'
FROM kb_versions h
JOIN kb_versions m ON m.page_id = (SELECT id FROM kb_pages WHERE slug = 'meetings')
WHERE h.page_id = (SELECT id FROM kb_pages WHERE slug = 'how-we-work')
  AND h.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = h.page_id)
  AND m.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = m.page_id)
  AND instr(h.body, '- **Consistent, in-person meetings that people prepare for.**') > 0
  AND instr(h.body, '- **The best arguments win, not whoever yells the loudest.**') > instr(h.body, '- **Consistent, in-person meetings that people prepare for.**')
  AND instr(m.body, '- **Written updates') > 0
  AND instr(m.body, '- **Consistent, in-person meetings that people prepare for.**') = 0;

-- 1b. Bullet #4 -> Who decides (inserted right after "The president has the final say", before "One-way and two-way doors").
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	w.page_id,
	substr(w.body, 1, instr(w.body, '- **One-way and two-way doors.**') - 1)
		|| rtrim(substr(h.body, instr(h.body, '- **The best arguments win, not whoever yells the loudest.**'), instr(h.body, '- **People own their work, and the board removes whatever is in the way.**') - instr(h.body, '- **The best arguments win, not whoever yells the loudest.**')), char(10) || char(13))
		|| char(10)
		|| substr(w.body, instr(w.body, '- **One-way and two-way doors.**')),
	NULL,
	'Move decision-making principle from Culture & principles'
FROM kb_versions h
JOIN kb_versions w ON w.page_id = (SELECT id FROM kb_pages WHERE slug = 'who-decides')
WHERE h.page_id = (SELECT id FROM kb_pages WHERE slug = 'how-we-work')
  AND h.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = h.page_id)
  AND w.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = w.page_id)
  AND instr(h.body, '- **The best arguments win, not whoever yells the loudest.**') > 0
  AND instr(h.body, '- **People own their work, and the board removes whatever is in the way.**') > instr(h.body, '- **The best arguments win, not whoever yells the loudest.**')
  AND instr(w.body, '- **One-way and two-way doors.**') > 0
  AND instr(w.body, '- **The best arguments win, not whoever yells the loudest.**') = 0;

-- 1c. Bullets #5 & #9 -> Lead handbook & semester handoff.
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	(SELECT id FROM kb_pages WHERE slug = 'lead-handbook-semester-handoff'),
	rtrim(substr(h.body, instr(h.body, '- **People own their work, and the board removes whatever is in the way.**'), instr(h.body, '- **Move at lightning speed.**') - instr(h.body, '- **People own their work, and the board removes whatever is in the way.**')), char(10) || char(13))
		|| char(10)
		|| rtrim(substr(h.body, instr(h.body, '- **1:1s with a lead are for support.**')), char(10) || char(13)),
	NULL,
	'Move leadership & 1:1 norms from Culture & principles'
FROM kb_versions h
WHERE h.page_id = (SELECT id FROM kb_pages WHERE slug = 'how-we-work')
  AND h.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = h.page_id)
  AND instr(h.body, '- **People own their work, and the board removes whatever is in the way.**') > 0
  AND instr(h.body, '- **Move at lightning speed.**') > instr(h.body, '- **People own their work, and the board removes whatever is in the way.**')
  AND instr(h.body, '- **1:1s with a lead are for support.**') > 0
  AND NOT EXISTS (
	SELECT 1 FROM kb_versions existing
	WHERE existing.page_id = (SELECT id FROM kb_pages WHERE slug = 'lead-handbook-semester-handoff')
	  AND instr(existing.body, '- **People own their work, and the board removes whatever is in the way.**') > 0
  );

-- 1d. Bullet #7 -> Technical onboarding & Hive architecture.
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	(SELECT id FROM kb_pages WHERE slug = 'technical-onboarding-hive-architecture'),
	rtrim(substr(h.body, instr(h.body, '- **Clean up tech debt as you go.**'), instr(h.body, '- **Reply to club messages within a day or two, and if you can''t do something, say so early.**') - instr(h.body, '- **Clean up tech debt as you go.**')), char(10) || char(13)),
	NULL,
	'Move tech debt norm from Culture & principles'
FROM kb_versions h
WHERE h.page_id = (SELECT id FROM kb_pages WHERE slug = 'how-we-work')
  AND h.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = h.page_id)
  AND instr(h.body, '- **Clean up tech debt as you go.**') > 0
  AND instr(h.body, '- **Reply to club messages within a day or two, and if you can''t do something, say so early.**') > instr(h.body, '- **Clean up tech debt as you go.**')
  AND NOT EXISTS (
	SELECT 1 FROM kb_versions existing
	WHERE existing.page_id = (SELECT id FROM kb_pages WHERE slug = 'technical-onboarding-hive-architecture')
	  AND instr(existing.body, '- **Clean up tech debt as you go.**') > 0
  );

-- 1e. Bullets #6 & #8 -> Operating norms.
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	(SELECT id FROM kb_pages WHERE slug = 'operating-norms'),
	rtrim(substr(h.body, instr(h.body, '- **Move at lightning speed.**'), instr(h.body, '- **Clean up tech debt as you go.**') - instr(h.body, '- **Move at lightning speed.**')), char(10) || char(13))
		|| char(10)
		|| rtrim(substr(h.body, instr(h.body, '- **Reply to club messages within a day or two, and if you can''t do something, say so early.**'), instr(h.body, '- **1:1s with a lead are for support.**') - instr(h.body, '- **Reply to club messages within a day or two, and if you can''t do something, say so early.**')), char(10) || char(13)),
	NULL,
	'Move general operating norms from Culture & principles'
FROM kb_versions h
WHERE h.page_id = (SELECT id FROM kb_pages WHERE slug = 'how-we-work')
  AND h.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = h.page_id)
  AND instr(h.body, '- **Move at lightning speed.**') > 0
  AND instr(h.body, '- **Clean up tech debt as you go.**') > instr(h.body, '- **Move at lightning speed.**')
  AND instr(h.body, '- **Reply to club messages within a day or two, and if you can''t do something, say so early.**') > 0
  AND instr(h.body, '- **1:1s with a lead are for support.**') > instr(h.body, '- **Reply to club messages within a day or two, and if you can''t do something, say so early.**')
  AND NOT EXISTS (
	SELECT 1 FROM kb_versions existing
	WHERE existing.page_id = (SELECT id FROM kb_pages WHERE slug = 'operating-norms')
	  AND instr(existing.body, '- **Move at lightning speed.**') > 0
  );

-- 2. Merge Fundamental pillars + bullets #1 & #2 into Culture (how-we-work) and soft-remove Fundamental pillars.
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	h.page_id,
	rtrim(substr(h.body, 1, instr(h.body, '- **Consistent, in-person meetings that people prepare for.**') - 1), char(10) || char(13))
		|| char(10) || char(10)
		|| f.body,
	NULL,
	'Merge Fundamental pillars into Culture and move operational items to Operations & governance'
FROM kb_versions h
JOIN kb_versions f ON f.page_id = (SELECT id FROM kb_pages WHERE slug = 'fundamental-pillars')
WHERE h.page_id = (SELECT id FROM kb_pages WHERE slug = 'how-we-work')
  AND h.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = h.page_id)
  AND f.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = f.page_id)
  AND instr(h.body, '- **Consistent, in-person meetings that people prepare for.**') > 0;

UPDATE kb_pages
SET title = 'Culture'
WHERE slug = 'how-we-work';

UPDATE kb_pages
SET removed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE slug = 'fundamental-pillars'
  AND removed_at = '';

-- 3. Rename "Why Join?" -> "How to get involved" and clear the duplicate headings (keeping the website Join block).
UPDATE kb_pages
SET title = 'How to get involved'
WHERE slug = 'joining';

INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	j.page_id,
	'',
	NULL,
	'Remove headings duplicated from Who we are not; keep How to get involved focused on joining'
FROM kb_versions j
WHERE j.page_id = (SELECT id FROM kb_pages WHERE slug = 'joining')
  AND j.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = j.page_id)
  AND instr(j.body, '### Learn to work with large teams of people') > 0;
