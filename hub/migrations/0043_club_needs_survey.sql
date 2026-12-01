CREATE TABLE club_needs_responses (
	member_id INTEGER PRIMARY KEY REFERENCES members(id),
	answers TEXT NOT NULL CHECK(json_valid(answers)),
	updated_at TEXT NOT NULL
);
ALTER TABLE tasks ADD COLUMN club_needs_form INTEGER NOT NULL DEFAULT 0 CHECK(club_needs_form IN (0,1));
ALTER TABLE tasks ADD COLUMN club_needs_response INTEGER REFERENCES club_needs_responses(member_id);
CREATE INDEX tasks_club_needs_form ON tasks(assignee_id,status) WHERE club_needs_form=1;
CREATE INDEX tasks_club_needs_response ON tasks(club_needs_response) WHERE club_needs_response IS NOT NULL;
