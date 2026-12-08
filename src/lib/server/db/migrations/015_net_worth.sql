-- Net worth (DESIGN.md D10, D11). Worked out live from the accounts; nothing is stored per
-- date except history imported from before Tanuki (e.g. a spreadsheet).

-- Groups on the net worth page, e.g. Cash, Investments, Home, Debts. share_pct: your share
-- of the group shown beside it (home equity, D11), when the group is shared.
CREATE TABLE net_worth_groups (
	id        INTEGER PRIMARY KEY,
	name      TEXT NOT NULL UNIQUE,
	sort      INTEGER NOT NULL,
	share_pct INTEGER CHECK (share_pct BETWEEN 0 AND 100)
);
INSERT INTO net_worth_groups (id, name, sort) VALUES
	(1, 'Cash', 1), (2, 'Investments', 2), (3, 'Property', 3), (4, 'Debts', 4);

-- Which group an account is in (none: by its kind), and whether the second total leaves
-- it out (e.g. a locked-in retirement account).
ALTER TABLE accounts ADD COLUMN net_worth_group_id INTEGER REFERENCES net_worth_groups(id);
ALTER TABLE accounts ADD COLUMN net_worth_leave_out INTEGER NOT NULL DEFAULT 0;

-- Imported history: one row per date and line (an account or other figure as it was then).
CREATE TABLE net_worth_history (
	date       TEXT NOT NULL,
	line       TEXT NOT NULL,
	group_name TEXT NOT NULL,
	amount     INTEGER NOT NULL,   -- positive: asset; negative: debt
	leave_out  INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (date, line)
);
