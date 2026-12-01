-- Fold the Teams website section into each project team's own page, retire Project teams
-- and Decision log, and reorganize the Knowledge Base into four clear sections.

DELETE FROM kb_website_fields WHERE section = 'teams';

UPDATE kb_pages
SET removed_at = '2026-11-28T00:00:00.000Z'
WHERE slug IN ('project-teams', 'decision-log') AND removed_at = '';

-- 1. The club
UPDATE kb_pages SET area = 'The club', sort = 10 WHERE slug = 'what-we-are';
UPDATE kb_pages SET area = 'The club', sort = 20 WHERE slug = 'what-we-build';
UPDATE kb_pages SET title = 'Culture & principles', area = 'The club', sort = 30 WHERE slug = 'how-we-work';
UPDATE kb_pages SET area = 'The club', sort = 40 WHERE slug = 'joining';
UPDATE kb_pages SET area = 'The club', sort = 50 WHERE slug = 'where-things-live';

-- 2. Teams
UPDATE kb_pages SET area = 'Teams', sort = 110 WHERE slug = 'hardware';
UPDATE kb_pages SET area = 'Teams', sort = 120 WHERE slug = 'automation';
UPDATE kb_pages SET area = 'Teams', sort = 130 WHERE slug = 'cloud';
UPDATE kb_pages SET area = 'Teams', sort = 140 WHERE slug = 'research';
UPDATE kb_pages SET area = 'Teams', sort = 150 WHERE slug = 'design-product';
UPDATE kb_pages SET area = 'Teams', sort = 160 WHERE slug = 'business';
UPDATE kb_pages SET area = 'Teams', sort = 170 WHERE slug = 'exec-board';

-- 3. Operations & governance
UPDATE kb_pages SET area = 'Operations & governance', sort = 210 WHERE slug = 'meetings';
UPDATE kb_pages SET area = 'Operations & governance', sort = 220 WHERE slug = 'who-decides';
UPDATE kb_pages SET area = 'Operations & governance', sort = 230 WHERE slug = 'money';
UPDATE kb_pages SET area = 'Operations & governance', sort = 240 WHERE slug = 'long-term-goals';
UPDATE kb_pages SET title = 'Current plans', area = 'Operations & governance', sort = 250 WHERE slug = 'plans';

-- 4. Brand & outreach
UPDATE kb_pages SET area = 'Brand & outreach', sort = 310 WHERE slug = 'name-and-look';
UPDATE kb_pages SET area = 'Brand & outreach', sort = 320 WHERE slug = 'outreach-and-communications';
