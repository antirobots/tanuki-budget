-- Targets that repeat weekly, every two weeks or yearly, and "refill up to" (D8).
CREATE TABLE category_targets_new (
	category_id   INTEGER PRIMARY KEY REFERENCES categories(id),
	kind          TEXT NOT NULL
	              CHECK (kind IN ('weekly', 'biweekly', 'monthly', 'yearly', 'by_date')),
	amount        INTEGER NOT NULL CHECK (amount > 0),
	-- 'set_aside': assign the amount each time. 'refill': top up to it; leftovers count.
	mode          TEXT NOT NULL DEFAULT 'set_aside' CHECK (mode IN ('set_aside', 'refill')),
	start_date    TEXT,     -- weekly: any date on the day; biweekly: one of the dates
	due_month     TEXT,     -- by_date: 'YYYY-MM'
	month_of_year INTEGER CHECK (month_of_year BETWEEN 1 AND 12),   -- yearly
	CHECK ((kind IN ('weekly', 'biweekly')) = (start_date IS NOT NULL)),
	CHECK ((kind = 'by_date') = (due_month IS NOT NULL)),
	CHECK ((kind = 'yearly') = (month_of_year IS NOT NULL))
);
INSERT INTO category_targets_new (category_id, kind, amount, due_month)
	SELECT category_id, kind, amount, due_month FROM category_targets;
DROP TABLE category_targets;
ALTER TABLE category_targets_new RENAME TO category_targets;
