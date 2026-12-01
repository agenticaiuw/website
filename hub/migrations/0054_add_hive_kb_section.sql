-- Create a dedicated "Hive" Knowledge Base section between "The club" and "Teams"
-- by moving the Hive project overview ("What we build") and Hive technical onboarding page into it.

UPDATE kb_pages SET area = 'Hive', sort = 60 WHERE slug = 'what-we-build';
UPDATE kb_pages SET area = 'Hive', sort = 70 WHERE slug = 'technical-onboarding-hive-architecture';
