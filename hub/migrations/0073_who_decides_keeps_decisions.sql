-- "Who decides" keeps who decides: the decision rules, elections and money. The two sections about how
-- we work with each other (Leading & support, Operating norms), which 0065 merged in, move word for word
-- to the Culture page. Each page gets a new version, so both histories keep what was there before.
-- Nothing is written unless "Who decides" still has the three headings in that order.

INSERT INTO kb_revisions (page_id, body, edited_by, note)
SELECT
	c.id,
	rtrim(cb.body, char(10) || char(13) || ' ')
		|| char(10) || char(10)
		|| rtrim(
			substr(wb.body, instr(wb.body, '# Leading & support'), instr(wb.body, '# Money') - instr(wb.body, '# Leading & support')),
			char(10) || char(13) || ' '
		),
	NULL,
	'Move Leading & support and Operating norms here from Who decides'
FROM kb_pages c
JOIN kb_revisions cb ON cb.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = c.id)
JOIN kb_pages w ON w.slug = 'who-decides' AND w.removed_at = ''
JOIN kb_revisions wb ON wb.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = w.id)
WHERE c.slug = 'how-we-work' AND c.removed_at = ''
	AND instr(wb.body, '# Leading & support') > 0
	AND instr(wb.body, '# Operating norms') > instr(wb.body, '# Leading & support')
	AND instr(wb.body, '# Money') > instr(wb.body, '# Operating norms')
	AND instr(cb.body, '# Leading & support') = 0
	AND instr(cb.body, '# Operating norms') = 0;

-- Only once the Culture page has them.
INSERT INTO kb_revisions (page_id, body, edited_by, note)
SELECT
	w.id,
	rtrim(substr(wb.body, 1, instr(wb.body, '# Leading & support') - 1), char(10) || char(13) || ' ')
		|| char(10) || char(10)
		|| substr(wb.body, instr(wb.body, '# Money')),
	NULL,
	'Move Leading & support and Operating norms to Culture'
FROM kb_pages w
JOIN kb_revisions wb ON wb.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = w.id)
JOIN kb_pages c ON c.slug = 'how-we-work' AND c.removed_at = ''
JOIN kb_revisions cb ON cb.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = c.id)
WHERE w.slug = 'who-decides' AND w.removed_at = ''
	AND instr(wb.body, '# Leading & support') > 0
	AND instr(wb.body, '# Operating norms') > instr(wb.body, '# Leading & support')
	AND instr(wb.body, '# Money') > instr(wb.body, '# Operating norms')
	AND instr(cb.body, '# Leading & support') > 0
	AND instr(cb.body, '# Operating norms') > 0;
