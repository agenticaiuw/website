ALTER TABLE inbox_threads ADD COLUMN merged_into INTEGER REFERENCES inbox_threads(id);
CREATE INDEX inbox_parent ON inbox_messages(in_reply_to) WHERE in_reply_to != '';

-- The imported outreach original was filed separately from the AMD reply. Only move
-- the singleton when the recipient, ticket and exact parent Message-ID agree.
UPDATE inbox_threads SET merged_into=(
	SELECT r.thread_id FROM inbox_messages p JOIN inbox_messages r ON r.in_reply_to=p.message_id
	WHERE p.thread_id=inbox_threads.id AND p.message_id!='' AND p.to_emails='aup@amd.com'
	AND r.from_email='aup@amd.com' AND r.subject LIKE '%Request#00941384' AND r.thread_id!=p.thread_id
	LIMIT 1
) WHERE id IN (SELECT thread_id FROM inbox_messages WHERE to_emails='aup@amd.com')
AND (SELECT count(*) FROM inbox_messages WHERE thread_id=inbox_threads.id)=1;
UPDATE inbox_messages SET thread_id=(SELECT merged_into FROM inbox_threads WHERE id=thread_id)
WHERE thread_id IN (SELECT id FROM inbox_threads WHERE merged_into IS NOT NULL);
UPDATE inbox_scheduled SET thread_id=(SELECT merged_into FROM inbox_threads WHERE id=thread_id)
WHERE thread_id IN (SELECT id FROM inbox_threads WHERE merged_into IS NOT NULL);
UPDATE inbox_threads SET unread=0,status='done' WHERE merged_into IS NOT NULL;
