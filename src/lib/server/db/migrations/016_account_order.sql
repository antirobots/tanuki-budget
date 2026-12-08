-- The order of accounts in the sidebar, set by dragging. Accounts are listed by section
-- (cash, credit cards, tracking), and by this within a section; it starts alphabetical.
ALTER TABLE accounts ADD COLUMN sort INTEGER;
UPDATE accounts SET sort = (SELECT COUNT(*) FROM accounts b WHERE b.name < accounts.name);
