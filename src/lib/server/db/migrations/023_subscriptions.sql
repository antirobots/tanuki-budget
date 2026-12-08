-- Subscription finder (DESIGN.md "Subscription finder"). What Tanuki finds is worked out from
-- transactions each time; only your choices about it are kept, by payee.
CREATE TABLE subscription_choices (
	id              INTEGER PRIMARY KEY,
	payee_key       TEXT NOT NULL UNIQUE,     -- the payee, trimmed and lower case
	hidden          INTEGER NOT NULL DEFAULT 0, -- "Not a subscription"
	group_choice    TEXT CHECK (group_choice IN ('subscription', 'bill')),
	cancelled_after TEXT                      -- "Yes, I cancelled it": the last charge then
);

-- Notes already shown in the Inbox (or seen on the Subscriptions tab), so each shows once.
CREATE TABLE subscription_seen (
	note    TEXT PRIMARY KEY,
	seen_at TEXT NOT NULL
);
