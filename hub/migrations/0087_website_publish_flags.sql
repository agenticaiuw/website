-- Website publishing toggles for Hub photos and Hub meetings/events.
ALTER TABLE club_files ADD COLUMN show_on_website INTEGER NOT NULL DEFAULT 0;
ALTER TABLE meetings ADD COLUMN publish_website INTEGER NOT NULL DEFAULT 0;
ALTER TABLE meetings ADD COLUMN public_summary TEXT NOT NULL DEFAULT '';

-- Seed a small curated selection of organized club photos (execs/Business can toggle any photo in /photos).
UPDATE club_files
SET show_on_website = 1
WHERE removed_at = ''
  AND media_type LIKE 'image/%'
  AND key IN (
    '5d53951c-c599-47db-afee-ffc20de7eaf9',
    '0e0bb4d5-5c6b-4ec4-b3bd-1b660b5af4fc',
    '0b737d7d-bb5c-4d92-b874-127fb3ce85c4',
    '17fa4479-8f9d-4320-84b7-d816b7f157b6',
    '1d60f8dd-cf5c-497e-842c-1ff163f53b05',
    '342fc192-5b31-44b0-85d6-401a1e0ac809'
  );
