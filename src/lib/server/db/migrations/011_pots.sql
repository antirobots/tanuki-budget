-- tanuki: foreign_keys off
-- Shared pots (DESIGN.md D4). Each pot gets a category of its own, kind 'pot', that holds
-- Owed to the pot, like a card's payment category. SQLite can't change a CHECK in place,
-- so the categories table is rebuilt (the documented way: with foreign keys off, then
-- checked before committing).

CREATE TABLE categories_new (
	id         INTEGER PRIMARY KEY,
	group_id   INTEGER NOT NULL REFERENCES category_groups(id),
	name       TEXT NOT NULL,
	-- 'ready_to_assign' is the single inflow category; 'card_payment' tracks money set aside
	-- for a card; 'pot' is what you owe a shared pot (negative: you're ahead).
	kind       TEXT NOT NULL DEFAULT 'regular'
	           CHECK (kind IN ('regular', 'ready_to_assign', 'card_payment', 'pot')),
	account_id INTEGER REFERENCES accounts(id),   -- for card_payment and pot categories
	hidden     INTEGER NOT NULL DEFAULT 0,
	sort       INTEGER NOT NULL,
	icon       TEXT,
	UNIQUE (group_id, name)
);
INSERT INTO categories_new (id, group_id, name, kind, account_id, hidden, sort, icon)
	SELECT id, group_id, name, kind, account_id, hidden, sort, icon FROM categories;
DROP TABLE categories;
ALTER TABLE categories_new RENAME TO categories;

-- A gentle prompt once Owed to the pot passes this many cents. NULL: never.
ALTER TABLE accounts ADD COLUMN pot_prompt INTEGER;
