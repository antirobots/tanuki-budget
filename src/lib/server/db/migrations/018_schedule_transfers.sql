-- A scheduled transaction can be a transfer between two of your accounts (2026-12-06, for
-- the look-ahead forecast): money moving to a shared pot, or between chequing accounts.
-- On its date both sides are entered and linked as one transfer.
ALTER TABLE scheduled_transactions ADD COLUMN transfer_account_id INTEGER REFERENCES accounts(id);
