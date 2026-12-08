-- Targets keep the day a bill is due (D8): monthly and yearly targets get a due day, and
-- "by a date" targets a full date instead of a month.
CREATE TABLE category_targets_new (
	category_id   INTEGER PRIMARY KEY REFERENCES categories(id),
	kind          TEXT NOT NULL
	              CHECK (kind IN ('weekly', 'biweekly', 'monthly', 'yearly', 'by_date')),
	amount        INTEGER NOT NULL CHECK (amount > 0),
	mode          TEXT NOT NULL DEFAULT 'set_aside' CHECK (mode IN ('set_aside', 'refill')),
	start_date    TEXT,     -- weekly: any date on the day; biweekly: one of the dates
	month_of_year INTEGER CHECK (month_of_year BETWEEN 1 AND 12),   -- yearly
	due_day       INTEGER CHECK (due_day BETWEEN 1 AND 31),          -- monthly, yearly (optional)
	due_date      TEXT,     -- by_date: 'YYYY-MM-DD'
	CHECK ((kind IN ('weekly', 'biweekly')) = (start_date IS NOT NULL)),
	CHECK ((kind = 'by_date') = (due_date IS NOT NULL)),
	CHECK ((kind = 'yearly') = (month_of_year IS NOT NULL)),
	CHECK (due_day IS NULL OR kind IN ('monthly', 'yearly'))
);
INSERT INTO category_targets_new (category_id, kind, amount, mode, start_date, month_of_year, due_date)
	SELECT category_id, kind, amount, mode, start_date, month_of_year,
	       CASE WHEN due_month IS NOT NULL THEN due_month || '-01' END
	FROM category_targets;
DROP TABLE category_targets;
ALTER TABLE category_targets_new RENAME TO category_targets;
