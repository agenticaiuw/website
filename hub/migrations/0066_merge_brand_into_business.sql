-- Move Brand & outreach (Name and look + Outreach and communications) into the Business team page:
-- 1. Merge Markdown bodies verbatim into Business.
-- 2. Reassign website blocks (club, pages, links, partners, press) and the social calendar to Business.
-- 3. Soft-remove Name and look and Outreach and communications (preserving revision history).
-- 4. Drop the now-empty Brand & outreach section from kb_structure_revisions.

INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	b.id,
	trim(
		COALESCE(
			NULLIF(rtrim((
				SELECT v.body FROM kb_versions v WHERE v.page_id = b.id ORDER BY v.id DESC LIMIT 1
			), char(10) || char(13)), '') || char(10) || char(10),
			''
		)
		|| COALESCE(
			'# Name and look' || char(10)
			|| NULLIF(rtrim((
				SELECT v.body FROM kb_versions v
				WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'name-and-look')
				ORDER BY v.id DESC LIMIT 1
			), char(10) || char(13)), '') || char(10) || char(10),
			''
		)
		|| COALESCE(
			'# Outreach and communications' || char(10)
			|| NULLIF(rtrim((
				SELECT v.body FROM kb_versions v
				WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'outreach-and-communications')
				ORDER BY v.id DESC LIMIT 1
			), char(10) || char(13)), ''),
			''
		),
		char(10) || char(13)
	),
	NULL,
	'Merge Name and look and Outreach and communications into Business'
FROM kb_pages b
WHERE b.slug = 'business'
  AND instr(COALESCE((SELECT v.body FROM kb_versions v WHERE v.page_id = b.id ORDER BY v.id DESC LIMIT 1), ''), '# Name and look') = 0
  AND (
	EXISTS (SELECT 1 FROM kb_versions v WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'name-and-look') AND trim(v.body) <> '')
	OR EXISTS (SELECT 1 FROM kb_versions v WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'outreach-and-communications') AND trim(v.body) <> '')
  );

UPDATE kb_website_fields
SET page_id = (SELECT id FROM kb_pages WHERE slug = 'business'),
    sort = CASE section
		WHEN 'club' THEN 10
		WHEN 'pages' THEN 20
		WHEN 'links' THEN 30
		WHEN 'partners' THEN 40
		WHEN 'press' THEN 50
		ELSE sort
	END
WHERE section IN ('club', 'pages', 'links', 'partners', 'press')
  AND EXISTS (SELECT 1 FROM kb_pages WHERE slug = 'business');

UPDATE kb_pages SET has_social_calendar = 1 WHERE slug = 'business';
UPDATE kb_pages SET has_social_calendar = 0 WHERE slug = 'outreach-and-communications';

UPDATE kb_pages
SET removed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE slug IN ('name-and-look', 'outreach-and-communications')
  AND removed_at = '';

INSERT INTO kb_structure_revisions (body, edited_by, note)
SELECT
	json_remove(r.body, '$.sections[3]'),
	NULL,
	'Merge Brand & outreach into Business and drop empty Brand & outreach section'
FROM kb_structure_revisions r
WHERE r.id = (SELECT MAX(id) FROM kb_structure_revisions)
  AND json_extract(r.body, '$.sections[3].name') = 'Brand & outreach';
