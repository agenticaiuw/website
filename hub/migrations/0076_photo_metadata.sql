-- Store EXIF capture timestamp (taken_at) and user-defined photo group names (photo_group) on club_files.
ALTER TABLE club_files ADD COLUMN taken_at TEXT NOT NULL DEFAULT '';
ALTER TABLE club_files ADD COLUMN photo_group TEXT NOT NULL DEFAULT '';
