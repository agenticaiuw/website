-- Redistribute "Current plans" bullets verbatim into their proper KB pages and retire "Current plans":
-- - Newsletter -> Outreach and communications
-- - 1:1s with the board, Anonymous feedback, Next semester's board meeting -> Exec Board (execs only)
-- - Meeting recordings, Meeting times on the website -> Meetings
-- - Join form -> dropped (repetitive pointer to /handbook/joining)

-- 1. Newsletter -> Outreach and communications.
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	(SELECT id FROM kb_pages WHERE slug = 'outreach-and-communications'),
	rtrim(substr(p.body, instr(p.body, '- **Newsletter.**'), instr(p.body, '- **Join form.**') - instr(p.body, '- **Newsletter.**')), char(10) || char(13)),
	NULL,
	'Move Newsletter note from Current plans'
FROM kb_versions p
WHERE p.page_id = (SELECT id FROM kb_pages WHERE slug = 'plans')
  AND p.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = p.page_id)
  AND instr(p.body, '- **Newsletter.**') > 0
  AND instr(p.body, '- **Join form.**') > instr(p.body, '- **Newsletter.**')
  AND NOT EXISTS (
	SELECT 1 FROM kb_versions existing
	WHERE existing.page_id = (SELECT id FROM kb_pages WHERE slug = 'outreach-and-communications')
	  AND instr(existing.body, '- **Newsletter.**') > 0
  );

-- 2. 1:1s with the board, Anonymous feedback, Next semester's board meeting -> Exec Board.
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	e.page_id,
	e.body
		|| char(10) || char(10)
		|| rtrim(substr(p.body, instr(p.body, '- **1:1s with the board.**'), instr(p.body, '- **Meeting recordings,**') - instr(p.body, '- **1:1s with the board.**')), char(10) || char(13))
		|| char(10)
		|| rtrim(substr(p.body, instr(p.body, '- **Next semester''s board meeting.**')), char(10) || char(13)),
	NULL,
	'Move board 1:1s, feedback form, and board meeting scheduling from Current plans'
FROM kb_versions p
JOIN kb_versions e ON e.page_id = (SELECT id FROM kb_pages WHERE slug = 'exec-board')
WHERE p.page_id = (SELECT id FROM kb_pages WHERE slug = 'plans')
  AND p.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = p.page_id)
  AND e.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = e.page_id)
  AND instr(p.body, '- **1:1s with the board.**') > 0
  AND instr(p.body, '- **Meeting recordings,**') > instr(p.body, '- **1:1s with the board.**')
  AND instr(p.body, '- **Next semester''s board meeting.**') > 0
  AND instr(e.body, '- **1:1s with the board.**') = 0;

-- 3. Meeting recordings & Meeting times on the website -> Meetings.
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	m.page_id,
	m.body
		|| char(10)
		|| rtrim(substr(p.body, instr(p.body, '- **Meeting recordings,**'), instr(p.body, '- **Next semester''s board meeting.**') - instr(p.body, '- **Meeting recordings,**')), char(10) || char(13)),
	NULL,
	'Move meeting recordings and website meeting times notes from Current plans'
FROM kb_versions p
JOIN kb_versions m ON m.page_id = (SELECT id FROM kb_pages WHERE slug = 'meetings')
WHERE p.page_id = (SELECT id FROM kb_pages WHERE slug = 'plans')
  AND p.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = p.page_id)
  AND m.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = m.page_id)
  AND instr(p.body, '- **Meeting recordings,**') > 0
  AND instr(p.body, '- **Next semester''s board meeting.**') > instr(p.body, '- **Meeting recordings,**')
  AND instr(m.body, '- **Meeting recordings,**') = 0;

-- 4. Retire Current plans (soft-remove, preserving full revision history).
UPDATE kb_pages
SET removed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE slug = 'plans'
  AND removed_at = '';
