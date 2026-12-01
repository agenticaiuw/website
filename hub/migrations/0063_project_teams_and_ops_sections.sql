-- Reorganize KB sections:
-- 1. Rename "Hive" -> "Project & teams" and move engineering/product teams (Hardware, Automation, Cloud, Research, Product Design) into it.
-- 2. Move Exec Board and Business into "Operations & governance" (keeping Business sort after Product Design so /teams order stays unchanged).
-- 3. Update latest kb_structure_revisions section order ("Hive" -> "Project & teams", drop empty "Teams").

UPDATE kb_pages
SET area = 'Project & teams'
WHERE area = 'Hive'
   OR slug IN ('hardware', 'automation', 'cloud', 'research', 'product-design');

UPDATE kb_pages
SET area = 'Operations & governance', sort = 150
WHERE slug = 'exec-board';

UPDATE kb_pages
SET area = 'Operations & governance', sort = 152
WHERE slug = 'business';

INSERT INTO kb_structure_revisions (body, edited_by, note)
SELECT
	json_remove(json_set(r.body, '$.sections[1].name', 'Project & teams'), '$.sections[2]'),
	NULL,
	'Merge Hive and project teams into Project & teams; move Exec Board and Business to Operations & governance'
FROM kb_structure_revisions r
WHERE r.id = (SELECT MAX(id) FROM kb_structure_revisions)
  AND json_extract(r.body, '$.sections[1].name') = 'Hive'
  AND json_extract(r.body, '$.sections[2].name') = 'Teams';
