-- Tanuki initial schema. All money is INTEGER cents. Dates are ISO 'YYYY-MM-DD' text.
-- Sign convention: positive = into the account, negative = out of the account.

CREATE TABLE people (
	id      TEXT PRIMARY KEY,           -- e.g. 'me', 'sam'
	name    TEXT NOT NULL,
	is_self INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE accounts (
	id          INTEGER PRIMARY KEY,
	name        TEXT NOT NULL UNIQUE,
	kind        TEXT NOT NULL CHECK (kind IN ('cash', 'credit', 'loan', 'investment', 'tracking')),
	on_budget   INTEGER NOT NULL,
	closed      INTEGER NOT NULL DEFAULT 0,
	-- 'split': every transaction is shared with partner_id at partner_share_pct (D2)
	-- 'pot':   joint account with partner_id; bills planned at (100 - partner_share_pct)% (D4)
	role        TEXT CHECK (role IN ('split', 'pot')),
	partner_id  TEXT REFERENCES people(id),
	partner_share_pct INTEGER CHECK (partner_share_pct BETWEEN 0 AND 100),
	source_name TEXT                     -- name in the YNAB export
);

CREATE TABLE category_groups (
	id     INTEGER PRIMARY KEY,
	name   TEXT NOT NULL UNIQUE,
	hidden INTEGER NOT NULL DEFAULT 0,
	sort   INTEGER NOT NULL
);

CREATE TABLE categories (
	id         INTEGER PRIMARY KEY,
	group_id   INTEGER NOT NULL REFERENCES category_groups(id),
	name       TEXT NOT NULL,
	-- 'ready_to_assign' is the single inflow category; 'card_payment' tracks money set aside for a card
	kind       TEXT NOT NULL DEFAULT 'regular' CHECK (kind IN ('regular', 'ready_to_assign', 'card_payment')),
	account_id INTEGER REFERENCES accounts(id),   -- for card_payment categories
	hidden     INTEGER NOT NULL DEFAULT 0,
	sort       INTEGER NOT NULL,
	UNIQUE (group_id, name)
);

CREATE TABLE transactions (
	id            INTEGER PRIMARY KEY,
	account_id    INTEGER NOT NULL REFERENCES accounts(id),
	date          TEXT NOT NULL,
	payee         TEXT NOT NULL DEFAULT '',
	memo          TEXT NOT NULL DEFAULT '',
	amount        INTEGER NOT NULL,
	cleared       TEXT NOT NULL CHECK (cleared IN ('uncleared', 'cleared', 'reconciled')),
	-- regular:              spending/income, categorised through transaction_lines
	-- transfer:             between two of your own accounts; transfer_peer_id points at the other side
	-- opening:              starting balance
	-- adjustment:           reconciliation / balance update
	-- partner_payment:      partner paying a split account (reduces their balance, D3)
	-- partner_contribution: partner depositing into a pot (D4); never your income
	kind          TEXT NOT NULL CHECK (kind IN ('regular', 'transfer', 'opening', 'adjustment', 'partner_payment', 'partner_contribution')),
	transfer_peer_id INTEGER REFERENCES transactions(id),
	person_id     TEXT REFERENCES people(id),
	-- Part of `amount` that belongs to the partner on a split account. Same sign as amount.
	partner_share INTEGER NOT NULL DEFAULT 0,
	source        TEXT NOT NULL,           -- 'ynab', later 'file', 'simplefin', 'manual'
	source_ref    TEXT
);
CREATE INDEX transactions_account_date ON transactions(account_id, date);

-- Your portion of a transaction, by category. Lines sum to (amount - partner_share)
-- when present. Transfers between two on-budget accounts have no lines.
CREATE TABLE transaction_lines (
	id             INTEGER PRIMARY KEY,
	transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
	category_id    INTEGER REFERENCES categories(id),  -- NULL = not yet categorised
	amount         INTEGER NOT NULL,
	memo           TEXT NOT NULL DEFAULT ''
);
CREATE INDEX transaction_lines_category ON transaction_lines(category_id);

-- What a partner owes you (P2). A 'start' entry sets the balance at the end of its date
-- (e.g. at cutover); split-account shares, payments and 'adjustment' entries dated after
-- the latest start move it. Positive = the partner owes you.
CREATE TABLE partner_balance_entries (
	id        INTEGER PRIMARY KEY,
	person_id TEXT NOT NULL REFERENCES people(id),
	date      TEXT NOT NULL,
	kind      TEXT NOT NULL CHECK (kind IN ('start', 'adjustment')),
	amount    INTEGER NOT NULL,
	note      TEXT NOT NULL DEFAULT ''
);

CREATE TABLE scheduled_transactions (
	id            INTEGER PRIMARY KEY,
	account_id    INTEGER NOT NULL REFERENCES accounts(id),
	next_date     TEXT NOT NULL,
	payee         TEXT NOT NULL DEFAULT '',
	memo          TEXT NOT NULL DEFAULT '',
	amount        INTEGER NOT NULL,
	partner_share INTEGER NOT NULL DEFAULT 0,
	category_id   INTEGER REFERENCES categories(id),
	source        TEXT NOT NULL
);

-- YNAB's month-by-month plan, kept as history (D9: not recalculated).
CREATE TABLE ynab_plan_history (
	month       TEXT NOT NULL,   -- 'YYYY-MM'
	category_id INTEGER NOT NULL REFERENCES categories(id),
	assigned    INTEGER NOT NULL,
	activity    INTEGER NOT NULL,
	available   INTEGER NOT NULL,
	PRIMARY KEY (month, category_id)
);

-- Things the importer noticed that you may need to decide on.
CREATE TABLE import_issues (
	id      INTEGER PRIMARY KEY,
	source  TEXT NOT NULL,
	code    TEXT NOT NULL,
	message TEXT NOT NULL,
	amount  INTEGER,
	date    TEXT,
	ref     TEXT
);
