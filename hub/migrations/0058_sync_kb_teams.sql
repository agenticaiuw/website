-- Sync team names and visibility from the Knowledge Base so KB is the single source of truth.
UPDATE teams
SET name = (
	SELECT p.title FROM kb_pages p
	WHERE p.team_id = teams.id AND p.removed_at = ''
),
kind = (
	SELECT CASE p.audience WHEN 'execs' THEN 'exec' ELSE 'project' END
	FROM kb_pages p
	WHERE p.team_id = teams.id AND p.removed_at = ''
)
WHERE EXISTS (
	SELECT 1 FROM kb_pages p
	WHERE p.team_id = teams.id AND p.removed_at = ''
	  AND (
		p.title != teams.name
		OR (CASE p.audience WHEN 'execs' THEN 'exec' ELSE 'project' END) != teams.kind
	  )
);

-- Keep kb_pages and teams permanently in sync whenever either side changes.
DROP TRIGGER IF EXISTS team_document_create;
CREATE TRIGGER team_document_create AFTER INSERT ON teams BEGIN
	INSERT INTO kb_pages (team_id, slug, title, area, audience, sort)
	VALUES (
		NEW.id,
		'team.' || NEW.id,
		NEW.name,
		'Teams',
		CASE NEW.kind WHEN 'exec' THEN 'execs' ELSE 'members' END,
		COALESCE((SELECT MAX(sort) FROM kb_pages), 0) + 10
	);
END;

DROP TRIGGER IF EXISTS team_document_rename;
CREATE TRIGGER team_document_rename AFTER UPDATE OF name, kind ON teams BEGIN
	UPDATE kb_pages
	SET title = NEW.name,
	    audience = CASE NEW.kind WHEN 'exec' THEN 'execs' ELSE 'members' END
	WHERE team_id = NEW.id
	  AND (
		title != NEW.name
		OR audience != CASE NEW.kind WHEN 'exec' THEN 'execs' ELSE 'members' END
	  );
END;

DROP TRIGGER IF EXISTS kb_page_sync_team;
CREATE TRIGGER kb_page_sync_team AFTER UPDATE OF title, audience ON kb_pages WHEN NEW.team_id IS NOT NULL BEGIN
	UPDATE teams
	SET name = NEW.title,
	    kind = CASE NEW.audience WHEN 'execs' THEN 'exec' ELSE 'project' END
	WHERE id = NEW.team_id
	  AND (
		name != NEW.title
		OR kind != CASE NEW.audience WHEN 'execs' THEN 'exec' ELSE 'project' END
	  );
END;
