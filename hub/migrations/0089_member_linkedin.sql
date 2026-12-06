-- Add LinkedIn profile URL to members, backfill execs, and publish Automation + Fall Kickoff photos.
ALTER TABLE members ADD COLUMN linkedin TEXT NOT NULL DEFAULT '';

UPDATE members SET linkedin = 'https://www.linkedin.com/in/evan1liu/' WHERE id = 1 AND linkedin = '';
UPDATE members SET linkedin = 'https://www.linkedin.com/in/joslyn-deguzman/' WHERE id = 2 AND linkedin = '';
UPDATE members SET linkedin = 'https://www.linkedin.com/in/ryan-khalili/' WHERE id = 3 AND linkedin = '';
UPDATE members SET linkedin = 'https://www.linkedin.com/in/anandindukuri/' WHERE id = 4 AND linkedin = '';
UPDATE members SET linkedin = 'https://www.linkedin.com/in/ifesol/' WHERE id = 5 AND linkedin = '';
UPDATE members SET linkedin = 'https://www.linkedin.com/in/bala-shukla/' WHERE id = 6 AND linkedin = '';
UPDATE members SET linkedin = 'https://www.linkedin.com/in/zahramoosani/' WHERE id = 7 AND linkedin = '';

-- Automation Team (id 9): add camera-facing Browser team photo (IMG_4165).
UPDATE club_files
SET show_on_website = 1, website_team_id = 9
WHERE removed_at = '' AND key = '28144197-b8af-4b92-b9f7-c9bf2a435e5b';

-- Fall Kickoff event photos (website_team_id NULL -> matched to Fall kickoff meeting on /events/).
UPDATE club_files
SET show_on_website = 1, website_team_id = NULL
WHERE removed_at = '' AND key IN (
  '8ad55f3b-3b78-4c10-a08d-aa9c9dd28b3f',
  '7d5b44c4-d0a8-41e7-bc6f-d7e7f65befd3'
);
