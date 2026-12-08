-- Notes on the budget screen (D8): one per category (stays with it), one per month.
CREATE TABLE category_notes (
	category_id INTEGER PRIMARY KEY REFERENCES categories(id),
	note        TEXT NOT NULL
);
CREATE TABLE month_notes (
	month TEXT PRIMARY KEY,   -- 'YYYY-MM'
	note  TEXT NOT NULL
);
