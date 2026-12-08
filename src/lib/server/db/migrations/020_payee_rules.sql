-- Payee rules (2026-12-06): a payee you pin to a category, and optionally bank text that
-- means that payee ("AMZN MKTP" → Amazon). A rule always wins over what Tanuki learned.
CREATE TABLE payee_rules (
	id          INTEGER PRIMARY KEY,
	payee       TEXT NOT NULL UNIQUE COLLATE NOCASE,
	match       TEXT NOT NULL DEFAULT '',
	category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL
);
