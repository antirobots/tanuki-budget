-- Bank file import and the review inbox (DESIGN.md D6).

-- Everything that already exists (the YNAB history) counts as reviewed.
ALTER TABLE transactions ADD COLUMN approved INTEGER NOT NULL DEFAULT 1;
-- Payee exactly as the bank wrote it, kept for learning names and for display.
ALTER TABLE transactions ADD COLUMN bank_payee TEXT;
-- The bank's identity for this transaction (see BankRow.ref). One per account.
ALTER TABLE transactions ADD COLUMN bank_ref TEXT;
-- Why a person needs to look at it: NULL = Tanuki is confident,
-- 'new_payee' = no category history, 'possible_duplicate' = see duplicate_of.
ALTER TABLE transactions ADD COLUMN review TEXT;
ALTER TABLE transactions ADD COLUMN duplicate_of INTEGER REFERENCES transactions(id);
CREATE UNIQUE INDEX transactions_bank_ref ON transactions(account_id, bank_ref);
CREATE INDEX transactions_unapproved ON transactions(approved) WHERE approved = 0;

-- Which account a bank file belongs to, keyed by the account number (or name) in the file.
CREATE TABLE account_file_refs (
	ref        TEXT PRIMARY KEY,
	account_id INTEGER NOT NULL REFERENCES accounts(id)
);

-- Learned payee names: a normalised bank description → the name you use.
CREATE TABLE payee_aliases (
	key   TEXT PRIMARY KEY,
	payee TEXT NOT NULL
);

-- One upload of one or more files. Parsed rows are kept until imported, so a file whose
-- account isn't known yet can be finished after you pick the account.
CREATE TABLE import_files (
	id          INTEGER PRIMARY KEY,
	batch       TEXT NOT NULL,           -- upload timestamp; groups files sent together
	filename    TEXT NOT NULL,
	format      TEXT NOT NULL,
	account_ref TEXT,
	account_id  INTEGER REFERENCES accounts(id),
	status      TEXT NOT NULL CHECK (status IN ('needs_account', 'imported', 'failed')),
	parsed      TEXT,                    -- ParsedBankFile JSON while needs_account
	added       INTEGER NOT NULL DEFAULT 0,
	matched     INTEGER NOT NULL DEFAULT 0,
	skipped     INTEGER NOT NULL DEFAULT 0,
	bank_balance  INTEGER,
	tanuki_balance INTEGER,
	balance_as_of TEXT,
	balance_ok  INTEGER,
	error       TEXT
);
