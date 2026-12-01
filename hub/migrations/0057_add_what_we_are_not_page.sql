-- Add a blank (title-only) "What we are not" page under "The club" right after "What we are".
-- No body text is seeded; content will be authored directly by the club.

INSERT INTO kb_pages (slug, title, area, team_id, audience, sort)
VALUES ('what-we-are-not', 'What we are not', 'The club', NULL, 'members', 15)
ON CONFLICT(slug) DO NOTHING;
