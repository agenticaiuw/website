-- Signed git-style commit history for Knowledge Base and team documents.
ALTER TABLE kb_revisions ADD COLUMN commit_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE kb_revisions ADD COLUMN parent_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE kb_revisions ADD COLUMN signature TEXT NOT NULL DEFAULT '';

DROP TRIGGER IF EXISTS kb_note_insert;
DROP VIEW IF EXISTS kb_versions;
CREATE VIEW kb_versions AS SELECT id, page_id, body, edited_by, edited_at, note, commit_hash, parent_hash, signature
 FROM kb_revisions WHERE public_key IS NULL AND social_post_id IS NULL;
CREATE TRIGGER kb_note_insert INSTEAD OF INSERT ON kb_versions BEGIN
 INSERT INTO kb_revisions(page_id, body, edited_by, edited_at, note, commit_hash, parent_hash, signature) VALUES
 (NEW.page_id, NEW.body, NEW.edited_by, coalesce(NEW.edited_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), coalesce(NEW.note, ''), coalesce(NEW.commit_hash, ''), coalesce(NEW.parent_hash, ''), coalesce(NEW.signature, ''));
END;
