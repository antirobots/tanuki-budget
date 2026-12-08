-- Category targets (DESIGN.md D8): "$X a month" or "$X by a month".
CREATE TABLE category_targets (
	category_id INTEGER PRIMARY KEY REFERENCES categories(id),
	kind        TEXT NOT NULL CHECK (kind IN ('monthly', 'by_date')),
	amount      INTEGER NOT NULL CHECK (amount > 0),
	due_month   TEXT,                    -- 'YYYY-MM', for 'by_date'
	CHECK ((kind = 'by_date') = (due_month IS NOT NULL))
);
