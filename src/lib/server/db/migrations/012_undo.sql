-- Undo and redo (UAT 2026-11-29): every change made through the app is recorded as one
-- step, so it can be reversed and redone. The triggers that fill undo_changes are made
-- by undo.ts each time the database opens (they follow the tables' current columns).

-- One thing you did, e.g. "Approve Amazon −$15.11". undone = 1: undone, waiting for redo.
CREATE TABLE undo_steps (
	id     INTEGER PRIMARY KEY,
	label  TEXT NOT NULL,
	at     TEXT NOT NULL,
	undone INTEGER NOT NULL DEFAULT 0
);

-- Each row a step changed: the table, the row, and its values before and after (JSON).
CREATE TABLE undo_changes (
	id      INTEGER PRIMARY KEY,
	step_id INTEGER NOT NULL REFERENCES undo_steps(id) ON DELETE CASCADE,
	tbl     TEXT NOT NULL,
	op      TEXT NOT NULL CHECK (op IN ('insert', 'update', 'delete')),
	row_id  INTEGER NOT NULL,
	old     TEXT,
	new     TEXT
);
CREATE INDEX undo_changes_step ON undo_changes(step_id);

-- The step being recorded right now; NULL when nothing is (then changes aren't kept).
CREATE TABLE undo_recording (
	only    INTEGER PRIMARY KEY CHECK (only = 1),
	step_id INTEGER
);
INSERT INTO undo_recording (only, step_id) VALUES (1, NULL);
