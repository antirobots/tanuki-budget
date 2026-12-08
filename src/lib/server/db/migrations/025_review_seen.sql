-- Month in review (DESIGN.md "Month in review"): months whose Inbox note was opened or dismissed.
CREATE TABLE review_seen (
	month   TEXT PRIMARY KEY,
	seen_at TEXT NOT NULL
);
