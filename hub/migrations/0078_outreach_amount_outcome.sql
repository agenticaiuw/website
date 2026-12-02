-- Track grant/funding amounts and concrete meeting/application outcomes on Business team outreach records.
ALTER TABLE outreach ADD COLUMN amount TEXT NOT NULL DEFAULT '';
ALTER TABLE outreach ADD COLUMN outcome TEXT NOT NULL DEFAULT '';
