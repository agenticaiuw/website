-- Add title-only (blank) Knowledge Base pages for missing operational & onboarding topics.
-- No body text is seeded; content will be authored directly by the club.

INSERT INTO kb_pages (slug, title, area, team_id, audience, sort)
VALUES
	('technical-onboarding-hive-architecture', 'Technical onboarding & Hive architecture', 'The club', NULL, 'members', 25),
	('room-booking-event-playbook', 'Room booking & event playbook', 'Operations & governance', NULL, 'members', 215),
	('lead-handbook-semester-handoff', 'Lead handbook & semester handoff', 'Operations & governance', NULL, 'members', 225),
	('hardware-lab-logistics', 'Hardware & lab logistics', 'Operations & governance', NULL, 'members', 232),
	('compute-api-credits-tool-access', 'Compute, API credits & tool access', 'Operations & governance', NULL, 'members', 235),
	('sponsor-partner-guide', 'Sponsor & partner guide', 'Brand & outreach', NULL, 'members', 330)
ON CONFLICT(slug) DO NOTHING;
