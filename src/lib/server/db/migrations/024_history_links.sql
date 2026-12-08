-- Which account each line of imported net worth history was (DESIGN.md "Net worth"), so an
-- account's own chart can go back before Tanuki's first record of it. A line without a row
-- here isn't linked.
CREATE TABLE net_worth_history_links (
	line       TEXT PRIMARY KEY,
	account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE
);
