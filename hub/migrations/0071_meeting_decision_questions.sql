-- A decision can be written down before the meeting as the question to decide, and get its outcome
-- during it. `question` holds what is to be decided and `summary` what was decided: a row with a
-- question and an empty summary is still open. Rows from before this have a summary and no question.
ALTER TABLE meeting_decisions ADD COLUMN question TEXT NOT NULL DEFAULT '';
