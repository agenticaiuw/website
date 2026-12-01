-- Board cards keep public bios and booking links. Names and team assignments come from the roster.
WITH source AS (
 SELECT coalesce((SELECT data FROM site_content_versions WHERE section = 'board' ORDER BY id DESC LIMIT 1),
 '{"heading":"Meet the founding board","members":[{"name":"Evan Liu","title":"Founder and President","leads":"Hardware","subteam":"hardware","linkedin":"https://www.linkedin.com/in/evan1liu/","officeHours":"https://cal.com/evan-liu-u8mnsi/evan-s-office-hours?overlayCalendar=true","photo":"","blurb":""},{"name":"Joslyn DeGuzman","title":"Vice President","leads":"Product Design","subteam":"design","linkedin":"https://www.linkedin.com/in/joslyn-deguzman/","officeHours":"https://cal.com/joslyn-deguzman-thpsg1/15min?overlayCalendar=true&date=2026-09-23","photo":"","blurb":""},{"name":"Ryan Khalili","title":"Founding Member","leads":"Research","subteam":"research","linkedin":"https://www.linkedin.com/in/ryan-khalili/","officeHours":"https://cal.com/ryan-khalili2/30min?overlayCalendar=true","photo":"","blurb":""},{"name":"Anand Indukuri","title":"Founding Member","leads":"Cloud","subteam":"cloud","linkedin":"https://www.linkedin.com/in/anandindukuri/","officeHours":"https://cal.com/anand-indukuri-rbwhoj/cloud-team-office-hours?overlayCalendar=true","photo":"","blurb":""},{"name":"Ife Solarin","title":"Founding Member","leads":"Automation","subteam":"automation","linkedin":"https://www.linkedin.com/in/ifesol/","officeHours":"https://cal.com/ife-solarin-j1xfse/office-hours?overlayCalendar=true","photo":"","blurb":""},{"name":"Bala Shukla","title":"Founding Member","leads":"Automation","subteam":"automation","linkedin":"https://www.linkedin.com/in/bala-shukla/","officeHours":"https://cal.com/bala-shukla-z5su5x/15min?overlayCalendar=true","photo":"","blurb":""},{"name":"Zahra Moosani","title":"Founding Member","leads":"Business","subteam":"business","linkedin":"https://www.linkedin.com/in/zahramoosani/","officeHours":"https://calendly.com/zahrazmoosani/30min","photo":"","blurb":""}]}') AS data
), cards AS (
 SELECT item.key AS position, item.value AS card, m.id AS member_id
 FROM source, json_each(source.data, '$.members') item
 LEFT JOIN members m ON m.name = json_extract(item.value, '$.name') COLLATE NOCASE AND m.role = 'exec' AND m.active = 1
), resolved AS (
 SELECT json_set(json_remove(card, '$.name', '$.leads', '$.subteam'), '$.member', member_id) AS profile
 FROM cards ORDER BY position
)
INSERT INTO site_content_versions (section, data, note)
SELECT 'board', json_set(data, '$.members', (SELECT json_group_array(json(profile)) FROM resolved)), 'Use Hub roster identities and team assignments'
FROM source WHERE (SELECT count(*) FROM cards) > 0 AND NOT EXISTS (SELECT 1 FROM cards WHERE member_id IS NULL);
