-- Assign website-visible Hub photos to a specific team card on /teams/.
ALTER TABLE club_files ADD COLUMN website_team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL;

-- Exec Board (id 1): Fall 2026 Club Kickoff & Org Fair board photos.
UPDATE club_files
SET show_on_website = 1, website_team_id = 1
WHERE removed_at = '' AND key IN (
  '5d53951c-c599-47db-afee-ffc20de7eaf9',
  '0e0bb4d5-5c6b-4ec4-b3bd-1b660b5af4fc'
);

-- Cloud Team (id 3): Oct 11 & Nov 22 Cloud Team photos.
UPDATE club_files
SET show_on_website = 1, website_team_id = 3
WHERE removed_at = '' AND key IN (
  '0b737d7d-bb5c-4d92-b874-127fb3ce85c4',
  '944f53fc-fba8-4493-a90c-281653664769'
);

-- Automation Team (id 9): Oct 12 Browser Team & Sep 27 PC Team photos.
UPDATE club_files
SET show_on_website = 1, website_team_id = 9
WHERE removed_at = '' AND key IN (
  '17fa4479-8f9d-4320-84b7-d816b7f157b6',
  '1d60f8dd-cf5c-497e-842c-1ff163f53b05'
);

-- Business Team (id 8): Nov 22 Business Team photo.
UPDATE club_files
SET show_on_website = 1, website_team_id = 8
WHERE removed_at = '' AND key IN (
  '342fc192-5b31-44b0-85d6-401a1e0ac809'
);
