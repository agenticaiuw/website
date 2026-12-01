-- Remove the auto-seeded {{team_overview:N}} placeholder revision on untouched project team
-- documents so each team starts with a clean Markdown (.md) doc alongside its own per-team
-- website fields editor.
DELETE FROM kb_revisions
WHERE public_key IS NULL
  AND social_post_id IS NULL
  AND edited_by IS NULL
  AND note = 'Use the existing team overview'
  AND body GLOB '{{team_overview:[0-9]*}}'
  AND NOT EXISTS (
    SELECT 1 FROM kb_revisions newer
    WHERE newer.page_id = kb_revisions.page_id
      AND newer.public_key IS NULL
      AND newer.social_post_id IS NULL
      AND newer.id > kb_revisions.id
  );
