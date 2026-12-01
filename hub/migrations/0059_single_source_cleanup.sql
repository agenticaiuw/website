-- 1. Identify the Business team by flag instead of hardcoded team name so renaming it never breaks permissions/contacts.
ALTER TABLE teams ADD COLUMN is_business INTEGER NOT NULL DEFAULT 0;
UPDATE teams SET is_business = 1 WHERE lower(name) = 'business';

-- 2. Attach the social calendar to its KB page by flag instead of hardcoded slug.
ALTER TABLE kb_pages ADD COLUMN has_social_calendar INTEGER NOT NULL DEFAULT 0;
UPDATE kb_pages SET has_social_calendar = 1 WHERE slug = 'outreach-and-communications';

DROP TRIGGER IF EXISTS kb_post_insert;
DROP TRIGGER IF EXISTS kb_post_update;
DROP TRIGGER IF EXISTS kb_post_delete;
CREATE TRIGGER kb_post_insert INSTEAD OF INSERT ON social_posts BEGIN
	INSERT INTO kb_revisions(page_id, social_post_id, body, edited_by) VALUES (
		COALESCE((SELECT id FROM kb_pages WHERE has_social_calendar = 1 AND removed_at = '' LIMIT 1), (SELECT id FROM kb_pages WHERE slug = 'outreach-and-communications' LIMIT 1)),
		(SELECT coalesce(max(social_post_id), 0) + 1 FROM kb_revisions),
		json_object('platform', NEW.platform, 'post_date', NEW.post_date, 'post_time', NEW.post_time, 'body', NEW.body, 'owner_id', NEW.owner_id, 'status', coalesce(NEW.status, 'planned'), 'link', NEW.link, 'created_by', NEW.created_by, 'created_at', coalesce(NEW.created_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))),
		NEW.created_by
	);
END;
CREATE TRIGGER kb_post_update INSTEAD OF UPDATE ON social_posts BEGIN
	INSERT INTO kb_revisions(page_id, social_post_id, body) VALUES (
		COALESCE((SELECT id FROM kb_pages WHERE has_social_calendar = 1 AND removed_at = '' LIMIT 1), (SELECT id FROM kb_pages WHERE slug = 'outreach-and-communications' LIMIT 1)),
		OLD.id,
		json_object('platform', NEW.platform, 'post_date', NEW.post_date, 'post_time', NEW.post_time, 'body', NEW.body, 'owner_id', NEW.owner_id, 'status', coalesce(NEW.status, 'planned'), 'link', NEW.link, 'created_by', NEW.created_by, 'created_at', coalesce(NEW.created_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))
	);
END;
CREATE TRIGGER kb_post_delete INSTEAD OF DELETE ON social_posts BEGIN
	INSERT INTO kb_revisions(page_id, social_post_id, body) VALUES (
		COALESCE((SELECT id FROM kb_pages WHERE has_social_calendar = 1 AND removed_at = '' LIMIT 1), (SELECT id FROM kb_pages WHERE slug = 'outreach-and-communications' LIMIT 1)),
		OLD.id,
		'{"status":"deleted"}'
	);
END;

-- 3. Backfill board member titles from the Knowledge Base board block into members.title.
UPDATE members
SET title = COALESCE(
	(
		SELECT json_extract(m.value, '$.title')
		FROM json_each((SELECT data FROM site_content_versions WHERE section = 'board' ORDER BY id DESC LIMIT 1), '$.members') m
		WHERE CAST(json_extract(m.value, '$.member') AS INTEGER) = members.id
		   OR (json_extract(m.value, '$.member') IS NULL AND lower(json_extract(m.value, '$.name')) = lower(members.name))
		LIMIT 1
	),
	title
)
WHERE title = ''
  AND EXISTS (
	SELECT 1
	FROM json_each((SELECT data FROM site_content_versions WHERE section = 'board' ORDER BY id DESC LIMIT 1), '$.members') m
	WHERE (
		CAST(json_extract(m.value, '$.member') AS INTEGER) = members.id
		OR (json_extract(m.value, '$.member') IS NULL AND lower(json_extract(m.value, '$.name')) = lower(members.name))
	)
	  AND COALESCE(json_extract(m.value, '$.title'), '') != ''
  );

-- 4. Update Product Design's KB slug to match its current title if free.
UPDATE kb_pages
SET slug = 'product-design'
WHERE slug = 'design-product'
  AND title = 'Product Design'
  AND NOT EXISTS (SELECT 1 FROM kb_pages WHERE slug = 'product-design');

-- 5. Clear dead legacy teams.description column (team descriptions live in the Knowledge Base).
UPDATE teams SET description = '' WHERE description != '';

-- 6. Remove leftover retired "faq" key from the latest pages website block (keeping history intact).
INSERT INTO kb_revisions (page_id, public_key, public_version, body, edited_by, note)
SELECT
	r.page_id,
	'pages',
	(SELECT COALESCE(MAX(public_version), 0) + 1 FROM kb_revisions),
	json_remove(r.body, '$.faq'),
	NULL,
	'Remove retired faq page title'
FROM kb_revisions r
WHERE r.public_key = 'pages'
  AND r.public_version = (SELECT MAX(public_version) FROM kb_revisions WHERE public_key = 'pages')
  AND json_extract(r.body, '$.faq') IS NOT NULL;
