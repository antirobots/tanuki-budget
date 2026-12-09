-- Tags (DESIGN.md "Tags"): names put on whole transactions, any number each, to total things
-- that cut across categories (a trip, a renovation, a side business).
CREATE TABLE tags (
	id   INTEGER PRIMARY KEY,
	name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE transaction_tags (
	transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
	tag_id         INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
	PRIMARY KEY (transaction_id, tag_id)
);
CREATE INDEX transaction_tags_tag ON transaction_tags(tag_id);

-- Tags a payee rule adds to the downloads it matches.
CREATE TABLE payee_rule_tags (
	rule_id INTEGER NOT NULL REFERENCES payee_rules(id) ON DELETE CASCADE,
	tag_id  INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
	PRIMARY KEY (rule_id, tag_id)
);
