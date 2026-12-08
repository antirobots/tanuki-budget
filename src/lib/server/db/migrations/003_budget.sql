-- The budget (DESIGN.md D8). Tanuki calculates it from a start month onward; earlier
-- months stay as imported history (ynab_plan_history).

CREATE TABLE settings (
	key   TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

-- Money assigned to a category in a month ('YYYY-MM'). No row means nothing assigned.
CREATE TABLE budget_assignments (
	month       TEXT NOT NULL,
	category_id INTEGER NOT NULL REFERENCES categories(id),
	amount      INTEGER NOT NULL,
	PRIMARY KEY (month, category_id)
);

-- Each category's balance going into the start month. The Ready to Assign category's
-- row is the money not yet assigned at that point.
CREATE TABLE budget_openings (
	category_id INTEGER PRIMARY KEY REFERENCES categories(id),
	amount      INTEGER NOT NULL
);
