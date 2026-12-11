-- Subscriptions marked by hand (DESIGN.md "Subscriptions by hand"): a payee at an amount, and
-- how often it repeats. One per payee.
CREATE TABLE subscription_flags (
	id        INTEGER PRIMARY KEY,
	payee_key TEXT NOT NULL UNIQUE,   -- the payee, trimmed and lower case
	amount    INTEGER NOT NULL,       -- what was charged, positive cents
	every     INTEGER NOT NULL CHECK (every > 0),
	unit      TEXT NOT NULL CHECK (unit IN ('week', 'month', 'year'))
);
