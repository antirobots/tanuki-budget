-- Split accounts are settled per statement (D3): the day each statement closes.
ALTER TABLE accounts ADD COLUMN statement_day INTEGER CHECK (statement_day BETWEEN 1 AND 31);
