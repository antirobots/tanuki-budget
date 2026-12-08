-- SimpleFIN Bridge sync (DESIGN.md "SimpleFIN sync"). The access link itself is a setting,
-- encrypted (settings key 'simplefin_access'); so are the last fetch and its problems.

-- Each account SimpleFIN reports, and what it's linked to. account_id NULL: not linked yet
-- (left_out = 0) or deliberately left out (left_out = 1). Transactions or balance follow
-- from the Tanuki account: a budget account takes transactions, a tracking account takes
-- the balance.
CREATE TABLE simplefin_accounts (
	id           TEXT PRIMARY KEY,         -- SimpleFIN's account id
	org          TEXT NOT NULL,            -- the bank, as SimpleFIN names it
	name         TEXT NOT NULL,
	currency     TEXT NOT NULL,
	balance      INTEGER,                  -- last reported, cents, signed like amounts
	balance_date TEXT,
	account_id   INTEGER REFERENCES accounts(id),
	left_out     INTEGER NOT NULL DEFAULT 0,
	-- First date taken from SimpleFIN for this account (set by the first fetch after
	-- linking): earlier rows came from files or YNAB and are left alone.
	synced_from  TEXT,
	seen_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX simplefin_accounts_account ON simplefin_accounts(account_id)
	WHERE account_id IS NOT NULL;
