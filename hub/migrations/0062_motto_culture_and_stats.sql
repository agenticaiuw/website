-- 1. Update club motto to "The best way to predict the future is to create it." and display {{motto}} on Who we are.
-- 2. Fold "Think big" under Ambitious Builders and the Learning/Expo story under Curious Learners on Culture (verbatim).
-- 3. Rename "Who we are not" -> "What makes us different" and attach the "Why we started" website block to it.
-- 4. Seed live_stat_discord (refreshed automatically alongside Google Group by the Worker cron).

-- 1a. Update club.motto in kb_revisions (single source of truth for {{motto}} and the website).
INSERT INTO kb_revisions (page_id, public_key, public_version, body, edited_by, note)
SELECT
	r.page_id,
	'club',
	(SELECT COALESCE(MAX(public_version), 0) + 1 FROM kb_revisions),
	json_set(r.body, '$.motto', 'The best way to predict the future is to create it.'),
	NULL,
	'Update club motto to "The best way to predict the future is to create it."'
FROM kb_revisions r
WHERE r.public_key = 'club'
  AND r.public_version = (SELECT MAX(public_version) FROM kb_revisions WHERE public_key = 'club')
  AND COALESCE(json_extract(r.body, '$.motto'), '') != 'The best way to predict the future is to create it.';

-- 1b. Display live {{motto}} at the top of Who we are.
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	v.page_id,
	'> {{motto}}' || char(10) || char(10) || v.body,
	NULL,
	'Add live club motto placeholder to Who we are'
FROM kb_versions v
WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'what-we-are')
  AND v.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = v.page_id)
  AND instr(v.body, '{{motto}}') = 0;

-- 2. Nest "Learning comes first / Expo story" under Curious Learners and "Think big" under Ambitious Builders on Culture.
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	h.page_id,
	substr(h.body, instr(h.body, 'We are a community for'), instr(h.body, '- **Ambitious Builders:**') - instr(h.body, 'We are a community for'))
		|| '  ' || rtrim(substr(h.body, instr(h.body, '- **Learning comes first'), instr(h.body, 'We are a community for') - instr(h.body, '- **Learning comes first')), char(10) || char(13)) || char(10)
		|| substr(h.body, instr(h.body, '- **Ambitious Builders:**'), instr(h.body, '- **Generalists:**') - instr(h.body, '- **Ambitious Builders:**'))
		|| '  ' || rtrim(substr(h.body, 1, instr(h.body, '- **Learning comes first') - 1), char(10) || char(13)) || char(10)
		|| substr(h.body, instr(h.body, '- **Generalists:**')),
	NULL,
	'Fold Think big under Ambitious Builders and Expo story under Curious Learners'
FROM kb_versions h
WHERE h.page_id = (SELECT id FROM kb_pages WHERE slug = 'how-we-work')
  AND h.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = h.page_id)
  AND instr(h.body, '- **Learning comes first') > 0
  AND instr(h.body, 'We are a community for') > instr(h.body, '- **Learning comes first')
  AND instr(h.body, '- **Ambitious Builders:**') > instr(h.body, 'We are a community for')
  AND instr(h.body, '- **Generalists:**') > instr(h.body, '- **Ambitious Builders:**');

-- 3. Rename "Who we are not" -> "What makes us different" and move the "Why we started" website block onto it.
UPDATE kb_pages
SET title = 'What makes us different'
WHERE slug = 'what-we-are-not';

UPDATE kb_website_fields
SET page_id = (SELECT id FROM kb_pages WHERE slug = 'what-we-are-not')
WHERE section = 'reasons'
  AND EXISTS (SELECT 1 FROM kb_pages WHERE slug = 'what-we-are-not');

-- 4. Seed initial exact Discord count (cron refreshes both Discord and Google Group automatically).
INSERT OR IGNORE INTO meta (key, value) VALUES ('live_stat_discord', '570');
