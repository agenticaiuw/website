-- Move Events website block to /meetings and Board members website block to /people
-- instead of showing them inside Knowledge Base pages.
DELETE FROM kb_website_fields WHERE section IN ('events', 'board');
