-- Remove the FAQ website block and clear any publish_faq flags on Knowledge Base pages.

DELETE FROM kb_website_fields WHERE section = 'faq';
UPDATE kb_pages SET publish_faq = 0 WHERE publish_faq != 0;
