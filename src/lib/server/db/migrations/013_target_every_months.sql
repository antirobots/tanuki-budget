-- Monthly targets can repeat every few months (UAT 2026-11-29: a bill every 2 months).
-- every_months NULL or 1: every month. Above 1, first_due is one of the dates it's due,
-- and the target saves up for it like a yearly one.
ALTER TABLE category_targets ADD COLUMN every_months INTEGER CHECK (every_months BETWEEN 1 AND 12);
ALTER TABLE category_targets ADD COLUMN first_due TEXT;
