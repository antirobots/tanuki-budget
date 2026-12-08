-- Statements as the bank issued them (D3): the statement date and its New Balance. A
-- statement covers the day after the previous one up to its date; the partner's half is
-- their share of the New Balance. (statement_day stays as the usual day, to suggest the
-- next statement's date.)
CREATE TABLE statements (
	account_id  INTEGER NOT NULL REFERENCES accounts(id),
	close_date  TEXT NOT NULL,      -- 'YYYY-MM-DD', the statement date
	new_balance INTEGER NOT NULL,   -- what the statement says is owed (positive)
	PRIMARY KEY (account_id, close_date)
);
