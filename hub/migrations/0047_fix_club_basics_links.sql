-- Restore natural prose using live placeholders instead of "Club basics" links.
INSERT INTO kb_versions(page_id,body,note)
 SELECT p.id,replace(v.body,'See [Club basics](/handbook/name-and-look#club) for our name, university and motto.','{{club}} is a student club at the {{university}}. {{sub_motto}}'),'Show live club details instead of Club basics link'
 FROM kb_pages p JOIN kb_versions v ON v.id=(SELECT max(id) FROM kb_versions WHERE page_id=p.id)
 WHERE p.slug='what-we-are' AND v.body != replace(v.body,'See [Club basics](/handbook/name-and-look#club) for our name, university and motto.','{{club}} is a student club at the {{university}}. {{sub_motto}}');

INSERT INTO kb_versions(page_id,body,note)
 SELECT p.id,replace(v.body,'Counted from the club’s founding (see [Club basics](/handbook/name-and-look#club)):','Counted from April 19, {{founded}}:'),'Use live founding year instead of Club basics link'
 FROM kb_pages p JOIN kb_versions v ON v.id=(SELECT max(id) FROM kb_versions WHERE page_id=p.id)
 WHERE p.slug='long-term-goals' AND v.body != replace(v.body,'Counted from the club’s founding (see [Club basics](/handbook/name-and-look#club)):','Counted from April 19, {{founded}}:');
