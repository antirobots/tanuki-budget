-- The latest balance a bank reported for each account (a download or a SimpleFIN fetch),
-- so the sidebar can show whether Tanuki still agrees with it. amount is in Tanuki's sign
-- (what's owed is negative); sign_uncertain: the file didn't say which way round it was.
CREATE TABLE bank_balances (
	account_id     INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
	as_of          TEXT NOT NULL,
	amount         INTEGER NOT NULL,
	sign_uncertain INTEGER NOT NULL DEFAULT 0
);

-- Start from the newest balance already seen in imports.
INSERT INTO bank_balances (account_id, as_of, amount)
SELECT f.account_id, f.balance_as_of, f.bank_balance
FROM import_files f
WHERE f.id IN (
	SELECT MAX(id) FROM import_files
	WHERE account_id IS NOT NULL AND bank_balance IS NOT NULL AND balance_as_of IS NOT NULL
	GROUP BY account_id
);
