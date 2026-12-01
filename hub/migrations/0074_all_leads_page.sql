-- The All Leads page's document: what the club expects of leads and execs, in Evan's words (2026-12-01).
-- It is an ordinary Knowledge base page every member can read and execs edit; the hub's All Leads page
-- (/teams/leads) shows it to the leads and execs, next to their next meeting and who they are.

INSERT INTO kb_pages (slug, title, area, team_id, audience, sort)
VALUES ('all-leads', 'All Leads', 'Operations & governance', NULL, 'members', 151)
ON CONFLICT(slug) DO NOTHING;

INSERT INTO kb_revisions (page_id, body, edited_by, note)
SELECT p.id,
	'- Leads commit at least 5 hours a week.' || char(10) || '- Execs commit 15 hours a week.',
	NULL,
	'Expectations for leads and execs, as Evan gave them'
FROM kb_pages p
WHERE p.slug = 'all-leads' AND NOT EXISTS (SELECT 1 FROM kb_versions v WHERE v.page_id = p.id);
