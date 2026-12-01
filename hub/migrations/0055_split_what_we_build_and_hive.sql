-- Move "What we build" (general long-term club project philosophy) back to "The club",
-- create a dedicated title-only "Hive overview" page under "Hive" (no prose seeded),
-- and move the Hive public website block (`project`) onto it.

UPDATE kb_pages SET area = 'The club', sort = 20 WHERE slug = 'what-we-build';

INSERT INTO kb_pages (slug, title, area, team_id, audience, sort)
VALUES ('hive', 'Hive overview', 'Hive', NULL, 'members', 60)
ON CONFLICT(slug) DO NOTHING;

UPDATE kb_pages SET area = 'Hive', sort = 60 WHERE slug = 'hive';
UPDATE kb_pages SET area = 'Hive', sort = 70 WHERE slug = 'technical-onboarding-hive-architecture';

UPDATE kb_website_fields
SET page_id = (SELECT id FROM kb_pages WHERE slug = 'hive')
WHERE section = 'project'
  AND EXISTS (SELECT 1 FROM kb_pages WHERE slug = 'hive');
