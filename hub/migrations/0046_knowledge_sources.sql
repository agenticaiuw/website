-- Keep older revisions intact and update only unchanged source material.
INSERT INTO site_content_versions(section,data,note)
 SELECT 'faq',json_set(v.data,'$.items[' || i.key || ']',json('{"q":"What is {{club}}?","a":"{{club}} is a student club at the {{university}}, founded in {{founded}}. {{sub_motto}}","links":[]}')),'Use the owning knowledge-base fields'
 FROM (SELECT data FROM site_content_versions WHERE section='faq' ORDER BY id DESC LIMIT 1) v,
 json_each(v.data,'$.items') i WHERE json(i.value)=json('{"q":"What is Agentic AI UW?","a":"{{club}} is the flagship AI club at the {{university}}, founded in {{founded}}. We build agentic AI products that make a difference in everyday life. We are a community of builders, learners, entrepreneurs and techno optimists, open to every major.","links":[]}');

INSERT INTO site_content_versions(section,data,note)
 SELECT 'faq',json_set(v.data,'$.items[' || i.key || ']',json('{"q":"How big is {{club}}?","a":"{{club}} has {{stats_sentence}}.","links":[]}')),'Use the owning knowledge-base fields'
 FROM (SELECT data FROM site_content_versions WHERE section='faq' ORDER BY id DESC LIMIT 1) v,
 json_each(v.data,'$.items') i WHERE json(i.value)=json('{"q":"How big is Agentic AI UW?","a":"{{club}} has {{stats_sentence}}.","links":[]}');

INSERT INTO site_content_versions(section,data,note)
 SELECT 'faq',json_set(v.data,'$.items[' || i.key || ']',json('{"q":"What is the club building?","a":"{{hive_summary}}","links":[{"label":"See the project","href":"/hive/"},{"label":"Code on GitHub","href":"{{hive_repo}}"}]}')),'Use the owning knowledge-base fields'
 FROM (SELECT data FROM site_content_versions WHERE section='faq' ORDER BY id DESC LIMIT 1) v,
 json_each(v.data,'$.items') i WHERE json(i.value)=json('{"q":"What is the club building?","a":"{{hive_summary}}","links":[{"label":"See the project","href":"/hive/"},{"label":"Code on GitHub","href":"https://github.com/agenticaiuw/hive"}]}');

INSERT INTO site_content_versions(section,data,note)
 SELECT 'faq',json_set(v.data,'$.items[' || i.key || ']',json('{"q":"Who runs {{club}}?","a":"The founding board is {{board_sentence}}.","links":[{"label":"Meet the founding board","href":"/#team"}]}')),'Use the owning knowledge-base fields'
 FROM (SELECT data FROM site_content_versions WHERE section='faq' ORDER BY id DESC LIMIT 1) v,
 json_each(v.data,'$.items') i WHERE json(i.value)=json('{"q":"Who runs Agentic AI UW?","a":"A seven-person founding board: {{board_sentence}}. Each board member heads a project team and holds office hours.","links":[{"label":"Meet the founding board","href":"/#team"}]}');

INSERT INTO site_content_versions(section,data,note)
 SELECT 'faq',json_set(v.data,'$.items[' || i.key || ']',json('{"q":"Do I need to be a computer science major or have AI experience?","a":"{{join_eligibility}}","links":[]}')),'Use the owning knowledge-base fields'
 FROM (SELECT data FROM site_content_versions WHERE section='faq' ORDER BY id DESC LIMIT 1) v,
 json_each(v.data,'$.items') i WHERE json(i.value)=json('{"q":"Do I need to be a computer science major or have AI experience?","a":"No. Every major and every level is welcome, and no prior AI experience is needed. Business and design teams build alongside engineers.","links":[]}');

INSERT INTO site_content_versions(section,data,note)
 SELECT 'faq',json_set(v.data,'$.items[' || i.key || ']',json('{"q":"How do I join {{club}}?","a":"{{join_steps}}","links":[{"label":"Discord","href":"{{social:Discord}}"},{"label":"Book office hours","href":"/join/#office-hours"}]}')),'Use the owning knowledge-base fields'
 FROM (SELECT data FROM site_content_versions WHERE section='faq' ORDER BY id DESC LIMIT 1) v,
 json_each(v.data,'$.items') i WHERE json(i.value)=json('{"q":"How do I join Agentic AI UW?","a":"{{join_steps}}","links":[{"label":"Discord","href":"{{social:Discord}}"},{"label":"Book office hours","href":"/join/#office-hours"}]}');

INSERT INTO site_content_versions(section,data,note)
 SELECT 'faq',json_set(v.data,'$.items[' || i.key || ']',json('{"q":"How can a company, professor or researcher work with the club?","a":"{{partnerships}} Email {{email}}.","links":[{"label":"Partner with us","href":"/partners/"}]}')),'Use the owning knowledge-base fields'
 FROM (SELECT data FROM site_content_versions WHERE section='faq' ORDER BY id DESC LIMIT 1) v,
 json_each(v.data,'$.items') i WHERE json(i.value)=json('{"q":"How can a company, professor or researcher work with the club?","a":"Email {{email}}. We welcome sponsors, companies with a problem worth solving, faculty with an idea and anyone curious about what we build.","links":[{"label":"Partner with us","href":"/partners/"}]}');

INSERT INTO site_content_versions(section,data,note)
 SELECT 'faq',json_set(v.data,'$.items[' || i.key || ']',json('{"q":"Has {{club}} been in the news?","a":"{{press_story}}","links":[{"label":"Read the article","href":"{{press_url}}"}]}')),'Use the owning knowledge-base fields'
 FROM (SELECT data FROM site_content_versions WHERE section='faq' ORDER BY id DESC LIMIT 1) v,
 json_each(v.data,'$.items') i WHERE json(i.value)=json('{"q":"Has Agentic AI UW been in the news?","a":"Yes. The Daily Cardinal, UW–Madison’s student newspaper, covered the club on September 3, 2026.","links":[{"label":"Read the article","href":"https://www.dailycardinal.com/article/2026/09/agentic-ai-uw-brings-next-step-in-artificial-intelligence-to-uw-madison"}]}');

INSERT INTO site_content_versions(section,data,note)
 SELECT 'faq',json_set(v.data,'$.items[' || i.key || ']',json('{"q":"Where can I follow {{club}}?","a":"{{social_channels}}","links":[]}')),'Use the owning knowledge-base fields'
 FROM (SELECT data FROM site_content_versions WHERE section='faq' ORDER BY id DESC LIMIT 1) v,
 json_each(v.data,'$.items') i WHERE json(i.value)=json('{"q":"Where can I follow Agentic AI UW?","a":"On Instagram (@agenticaiuw), LinkedIn (Agentic AI UW) and X (@AgenticAIUW). Day-to-day discussion happens in the club Discord.","links":[{"label":"Discord","href":"{{social:Discord}}"},{"label":"Instagram","href":"{{social:Instagram}}"},{"label":"LinkedIn","href":"{{social:LinkedIn}}"},{"label":"X","href":"{{social:X}}"}]}');

INSERT INTO site_content_versions(section,data,note)
 SELECT 'join',json_set(data,'$.eligibility','Every major and experience level is welcome. You can join without prior AI experience.','$.lede',replace(json_extract(data,'$.lede'),', and every major and every level is welcome.','.')),'Keep membership eligibility in Joining'
 FROM (SELECT data FROM site_content_versions WHERE section='join' ORDER BY id DESC LIMIT 1) WHERE json_type(data,'$.eligibility') IS NULL;

INSERT INTO kb_versions(page_id,body,note)
 SELECT p.id,replace(replace(v.body,'{{join_steps}} ',''),'The Hub includes active execs and people marked Lead on an active team in the All-Lead Meeting.','See [Meetings](/handbook/meetings) for All-Lead attendance.'),'Link shared facts to their knowledge-base source' FROM kb_pages p JOIN kb_versions v ON v.id=(SELECT max(id) FROM kb_versions WHERE page_id=p.id)
 WHERE p.slug='joining' AND v.body != replace(replace(v.body,'{{join_steps}} ',''),'The Hub includes active execs and people marked Lead on an active team in the All-Lead Meeting.','See [Meetings](/handbook/meetings) for All-Lead attendance.');

INSERT INTO kb_versions(page_id,body,note)
 SELECT p.id,replace(replace(v.body,'{{hive_summary}} ',''),'# This semester
{{hive_semester}}

',''),'Link shared facts to their knowledge-base source' FROM kb_pages p JOIN kb_versions v ON v.id=(SELECT max(id) FROM kb_versions WHERE page_id=p.id)
 WHERE p.slug='what-we-build' AND v.body != replace(replace(v.body,'{{hive_summary}} ',''),'# This semester
{{hive_semester}}

','');

INSERT INTO kb_versions(page_id,body,note)
 SELECT p.id,replace(v.body,'# The board
{{board}}

',''),'Link shared facts to their knowledge-base source' FROM kb_pages p JOIN kb_versions v ON v.id=(SELECT max(id) FROM kb_versions WHERE page_id=p.id)
 WHERE p.slug='who-decides' AND v.body != replace(v.body,'# The board
{{board}}

','');

INSERT INTO kb_versions(page_id,body,note)
 SELECT p.id,replace(replace(replace(v.body,'{{club}} is a student club at the {{university}}. {{sub_motto}}','See [Club basics](/handbook/name-and-look#club) for our name, university and motto.'),'{{vision}} {{motto}} ',''),'The club is open to all majors, though our projects are really more for CS students.','Our projects are geared toward CS students. See [Joining](/handbook/joining#join) for membership eligibility.'),'Link shared facts to their knowledge-base source' FROM kb_pages p JOIN kb_versions v ON v.id=(SELECT max(id) FROM kb_versions WHERE page_id=p.id)
 WHERE p.slug='what-we-are' AND v.body != replace(replace(replace(v.body,'{{club}} is a student club at the {{university}}. {{sub_motto}}','See [Club basics](/handbook/name-and-look#club) for our name, university and motto.'),'{{vision}} {{motto}} ',''),'The club is open to all majors, though our projects are really more for CS students.','Our projects are geared toward CS students. See [Joining](/handbook/joining#join) for membership eligibility.');

INSERT INTO kb_versions(page_id,body,note)
 SELECT p.id,replace(v.body,'see [What we are](/handbook/what-we-are)','see [Club basics](/handbook/name-and-look#club)'),'Link shared facts to their knowledge-base source' FROM kb_pages p JOIN kb_versions v ON v.id=(SELECT max(id) FROM kb_versions WHERE page_id=p.id)
 WHERE p.slug='long-term-goals' AND v.body != replace(v.body,'see [What we are](/handbook/what-we-are)','see [Club basics](/handbook/name-and-look#club)');

INSERT INTO kb_versions(page_id,body,note)
 SELECT p.id,replace(v.body,'Discord is for day-to-day chat, and GitHub (github.com/agenticaiuw) is for code.','See [Joining](/handbook/joining#join) for day-to-day communication. GitHub (github.com/agenticaiuw) is for code.'),'Link shared facts to their knowledge-base source' FROM kb_pages p JOIN kb_versions v ON v.id=(SELECT max(id) FROM kb_versions WHERE page_id=p.id)
 WHERE p.slug='where-things-live' AND v.body != replace(v.body,'Discord is for day-to-day chat, and GitHub (github.com/agenticaiuw) is for code.','See [Joining](/handbook/joining#join) for day-to-day communication. GitHub (github.com/agenticaiuw) is for code.');
