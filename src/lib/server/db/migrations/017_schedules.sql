-- Scheduled transactions repeat (D-schedules, 2026-12-06): every `every` weeks, months or
-- years, or just once. On its date one is entered in its account as pending, and the bank's
-- download is matched to it. `day` keeps a monthly or yearly one on its day of the month
-- (so the 31st stays the last day). Ones brought over from YNAB didn't say how often they
-- repeat: they wait (needs_check) until you've looked at Tanuki's guess.
ALTER TABLE scheduled_transactions ADD COLUMN every INTEGER NOT NULL DEFAULT 1;
ALTER TABLE scheduled_transactions ADD COLUMN unit TEXT NOT NULL DEFAULT 'month'
	CHECK (unit IN ('once', 'week', 'month', 'year'));
ALTER TABLE scheduled_transactions ADD COLUMN day INTEGER;
ALTER TABLE scheduled_transactions ADD COLUMN needs_check INTEGER NOT NULL DEFAULT 0;
UPDATE scheduled_transactions SET needs_check = 1, day = CAST(substr(next_date, 9, 2) AS INTEGER);
