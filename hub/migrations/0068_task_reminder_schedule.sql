-- Per-task email reminder selection.
-- Default stops after the day-after reminder instead of emailing every day while overdue.
ALTER TABLE tasks ADD COLUMN reminders TEXT NOT NULL DEFAULT 'assigned,before,due,after';
