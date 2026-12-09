-- Allow meeting slide decks & attachments up to 32 MiB (was 8 MiB).
PRAGMA defer_foreign_keys = ON;

CREATE TABLE meeting_attachments_new (
	id TEXT PRIMARY KEY,
	meeting_id INTEGER REFERENCES meetings(id) ON DELETE SET NULL,
	agenda_id INTEGER REFERENCES meeting_agenda(id) ON DELETE SET NULL,
	original_meeting_id INTEGER NOT NULL,
	original_agenda_id INTEGER,
	author_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
	name TEXT NOT NULL,
	media_type TEXT NOT NULL,
	size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 33554432),
	removed INTEGER NOT NULL DEFAULT 0,
	created_at TEXT,
	display_name TEXT
);

INSERT INTO meeting_attachments_new (id, meeting_id, agenda_id, original_meeting_id, original_agenda_id, author_id, name, media_type, size, removed, created_at, display_name)
SELECT id, meeting_id, agenda_id, original_meeting_id, original_agenda_id, author_id, name, media_type, size, removed, created_at, display_name
FROM meeting_attachments;

CREATE TABLE meeting_attachment_chunks_new (
	file_id TEXT NOT NULL REFERENCES meeting_attachments_new(id),
	part INTEGER NOT NULL,
	data BLOB NOT NULL CHECK (length(data) BETWEEN 1 AND 1048576),
	PRIMARY KEY (file_id, part)
);

INSERT INTO meeting_attachment_chunks_new (file_id, part, data)
SELECT file_id, part, data FROM meeting_attachment_chunks;

DROP TABLE meeting_attachment_chunks;
DROP TABLE meeting_attachments;

ALTER TABLE meeting_attachments_new RENAME TO meeting_attachments;
ALTER TABLE meeting_attachment_chunks_new RENAME TO meeting_attachment_chunks;

CREATE INDEX meeting_attachments_meeting ON meeting_attachments(meeting_id, removed);
