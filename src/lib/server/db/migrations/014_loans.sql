-- Loans with a payment schedule (DESIGN.md D5): each payment is split into interest and
-- principal; the principal is recorded on the loan account so its balance goes down.

CREATE TABLE loans (
	account_id    INTEGER PRIMARY KEY REFERENCES accounts(id),
	rate_bp       INTEGER NOT NULL CHECK (rate_bp >= 0),   -- yearly rate, 399 = 3.99%
	compounding   TEXT NOT NULL CHECK (compounding IN ('semi_annual', 'monthly')),
	payment       INTEGER NOT NULL CHECK (payment > 0),
	frequency     TEXT NOT NULL CHECK (frequency IN ('weekly', 'biweekly', 'monthly')),
	next_due      TEXT NOT NULL,   -- a payment date the schedule runs from, back and forward
	maturity_date TEXT             -- when the term ends (the rate is renewed then)
);

-- Payments Tanuki has worked out, one per due date, each with the transaction that
-- records its principal on the loan account.
CREATE TABLE loan_payments (
	account_id     INTEGER NOT NULL REFERENCES accounts(id),
	due_date       TEXT NOT NULL,
	payment        INTEGER NOT NULL,
	interest       INTEGER NOT NULL,
	principal      INTEGER NOT NULL,
	balance_after  INTEGER NOT NULL,   -- still owed (positive)
	transaction_id INTEGER NOT NULL REFERENCES transactions(id),
	PRIMARY KEY (account_id, due_date)
);
