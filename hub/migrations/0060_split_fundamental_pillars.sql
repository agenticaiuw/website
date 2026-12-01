-- Move the Fundamental pillars section from "Who we are" onto its own page under "The club",
-- preserving every word of the existing text verbatim.

INSERT INTO kb_pages (slug, title, area, team_id, audience, sort)
VALUES ('fundamental-pillars', 'Fundamental pillars', 'The club', NULL, 'members', 25)
ON CONFLICT(slug) DO NOTHING;

-- Copy the exact highlighted text ("We are a community for ..." through "# Our pillars" and its list)
-- to the new "Fundamental pillars" page if it has no revisions yet.
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	(SELECT id FROM kb_pages WHERE slug = 'fundamental-pillars'),
	substr(v.body, instr(v.body, 'We are a community for')),
	NULL,
	'Split Fundamental pillars into its own page'
FROM kb_versions v
WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'what-we-are')
  AND v.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = v.page_id)
  AND instr(v.body, 'We are a community for') > 0
  AND NOT EXISTS (
	SELECT 1 FROM kb_versions existing
	WHERE existing.page_id = (SELECT id FROM kb_pages WHERE slug = 'fundamental-pillars')
  );

-- Remove that moved section from "Who we are" (keeping revision history intact).
INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	v.page_id,
	rtrim(substr(v.body, 1, instr(v.body, 'We are a community for') - 1), char(10) || char(13) || ' '),
	NULL,
	'Move Fundamental pillars to its own page'
FROM kb_versions v
WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'what-we-are')
  AND v.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = v.page_id)
  AND instr(v.body, 'We are a community for') > 0;
