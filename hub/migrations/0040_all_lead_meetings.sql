ALTER TABLE meetings ADD COLUMN all_leads INTEGER NOT NULL DEFAULT 0 CHECK (all_leads IN (0,1) AND (all_leads = 0 OR kind = 'meeting'));
UPDATE meetings SET kind = 'meeting', all_leads = 1
WHERE lower(trim(replace(title, '-', ' '))) IN ('all lead meeting','all leads meeting');

CREATE VIEW all_lead_attendees AS
SELECT id AS member_id FROM members WHERE active = 1 AND role = 'exec'
UNION
SELECT tm.member_id FROM team_members tm
JOIN members mb ON mb.id = tm.member_id JOIN teams t ON t.id = tm.team_id
WHERE tm.is_lead = 1 AND mb.active = 1 AND t.archived = 0;
