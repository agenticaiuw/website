-- The Hive block no longer has "Why it's needed" or "Summary" (the owner asked for both to go on 2026-11-30).
-- A new version of the block without them; the earlier versions stay in its history.
INSERT INTO kb_revisions (page_id, public_key, public_version, body, edited_by, note)
SELECT
	r.page_id,
	'project',
	(SELECT COALESCE(MAX(public_version), 0) + 1 FROM kb_revisions),
	json_remove(r.body, '$.why', '$.summary'),
	NULL,
	'Remove Why it''s needed and Summary from the Hive block'
FROM kb_revisions r
WHERE r.public_key = 'project'
  AND r.public_version = (SELECT MAX(public_version) FROM kb_revisions WHERE public_key = 'project')
  AND (json_extract(r.body, '$.why') IS NOT NULL OR json_extract(r.body, '$.summary') IS NOT NULL);
