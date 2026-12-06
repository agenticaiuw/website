-- Separate Outreach scope ('UW' for internal UW-Madison vs 'External') from Type ('Grant', 'Office / Dept', 'Company', 'Club', 'Person').
ALTER TABLE outreach ADD COLUMN scope TEXT NOT NULL DEFAULT '';

-- Existing UW offices/departments move from kind='UW' to scope='UW', kind='Office / Dept'.
UPDATE outreach SET scope = 'UW', kind = 'Office / Dept' WHERE kind = 'UW';

-- UW-Madison grants (ASM, GSSF, CS Advising, CAI Commons, etc.).
UPDATE outreach
SET scope = 'UW'
WHERE kind = 'Grant'
  AND (
    lower(region) LIKE '%uw%'
    OR lower(organization) IN ('asm', 'gssf (general student services fund)', 'uw cs advising', 'cai commons')
    OR lower(organization) LIKE '%uw%'
    OR lower(organization) LIKE '%cai%'
    OR lower(organization) LIKE '%coe%'
  );

-- Campus student clubs.
UPDATE outreach SET scope = 'UW' WHERE kind = 'Club';

-- UW-Madison contacts by @wisc.edu email (e.g. Justin Hines).
UPDATE outreach SET scope = 'UW', kind = CASE WHEN kind = '' THEN 'Person' ELSE kind END WHERE scope = '' AND lower(email) LIKE '%@wisc.edu%';

-- Everything else defaults to External.
UPDATE outreach SET scope = 'External' WHERE scope = '';
