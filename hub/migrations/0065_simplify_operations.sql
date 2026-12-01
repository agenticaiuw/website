-- Simplify Operations & governance (11 -> 4 pages) and remove empty KB placeholders:
-- 1. Merge Lead handbook & semester handoff, Operating norms, and Money verbatim into Who decides.
-- 2. Move Long-term goals to The club.
-- 3. Soft-remove the 3 merged stubs and 4 empty placeholder pages
--    (Room booking & event playbook, Hardware & lab logistics,
--     Compute, API credits & tool access, and Sponsor & partner guide).

INSERT INTO kb_versions (page_id, body, edited_by, note)
SELECT
	w.page_id,
	rtrim(w.body, char(10) || char(13))
		|| COALESCE(
			char(10) || char(10) || '# Leading & support' || char(10)
			|| NULLIF(rtrim((
				SELECT v.body FROM kb_versions v
				WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'lead-handbook-semester-handoff')
				ORDER BY v.id DESC LIMIT 1
			), char(10) || char(13)), ''),
			''
		)
		|| COALESCE(
			char(10) || char(10) || '# Operating norms' || char(10)
			|| NULLIF(rtrim((
				SELECT v.body FROM kb_versions v
				WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'operating-norms')
				ORDER BY v.id DESC LIMIT 1
			), char(10) || char(13)), ''),
			''
		)
		|| COALESCE(
			char(10) || char(10) || '# Money' || char(10)
			|| NULLIF(rtrim((
				SELECT v.body FROM kb_versions v
				WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'money')
				ORDER BY v.id DESC LIMIT 1
			), char(10) || char(13)), ''),
			''
		),
	NULL,
	'Merge Lead handbook, Operating norms, and Money into Who decides'
FROM kb_versions w
WHERE w.page_id = (SELECT id FROM kb_pages WHERE slug = 'who-decides')
  AND w.id = (SELECT MAX(id) FROM kb_versions WHERE page_id = w.page_id)
  AND instr(w.body, '# Leading & support') = 0
  AND (
	EXISTS (SELECT 1 FROM kb_versions v WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'lead-handbook-semester-handoff') AND trim(v.body) <> '')
	OR EXISTS (SELECT 1 FROM kb_versions v WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'operating-norms') AND trim(v.body) <> '')
	OR EXISTS (SELECT 1 FROM kb_versions v WHERE v.page_id = (SELECT id FROM kb_pages WHERE slug = 'money') AND trim(v.body) <> '')
  );

-- Move Long-term goals to The club (between Culture at 40 and How to get involved at 50).
UPDATE kb_pages
SET area = 'The club', sort = 45
WHERE slug = 'long-term-goals'
  AND removed_at = '';

-- Soft-remove merged stubs and empty placeholder pages (preserving revision history).
UPDATE kb_pages
SET removed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE slug IN (
	'lead-handbook-semester-handoff',
	'operating-norms',
	'money',
	'room-booking-event-playbook',
	'hardware-lab-logistics',
	'compute-api-credits-tool-access',
	'sponsor-partner-guide'
)
  AND removed_at = '';
