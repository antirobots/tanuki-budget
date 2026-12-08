/**
 * The server database (DESIGN.md D1, Logins): logins, households and who belongs to which,
 * kept apart from every household's own file. Its layout is a short list of steps; the
 * database remembers how many have run (SQLite's user_version).
 */
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type ServerDB = Database.Database;

const STEPS: string[] = [
	`CREATE TABLE logins (
		id            INTEGER PRIMARY KEY,
		email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
		name          TEXT NOT NULL,
		password_hash TEXT NOT NULL,
		created_at    TEXT NOT NULL
	);
	CREATE TABLE households (
		id         INTEGER PRIMARY KEY,
		name       TEXT NOT NULL,
		-- The household's database, relative to the data folder.
		db_file    TEXT NOT NULL UNIQUE,
		created_at TEXT NOT NULL
	);
	CREATE TABLE memberships (
		login_id     INTEGER NOT NULL REFERENCES logins (id) ON DELETE CASCADE,
		household_id INTEGER NOT NULL REFERENCES households (id) ON DELETE CASCADE,
		role         TEXT NOT NULL CHECK (role IN ('owner', 'partner')),
		-- For a partner: which partner (people.id in the household's file) they are.
		person_id    TEXT,
		PRIMARY KEY (login_id, household_id)
	);
	-- A signed-in device. Only the hash of its token is kept.
	CREATE TABLE sessions (
		id           INTEGER PRIMARY KEY,
		token_hash   TEXT NOT NULL UNIQUE,
		login_id     INTEGER NOT NULL REFERENCES logins (id) ON DELETE CASCADE,
		device       TEXT NOT NULL,
		created_at   TEXT NOT NULL,
		last_seen_at TEXT NOT NULL,
		expires_at   TEXT NOT NULL
	);
	CREATE TABLE sign_in_failures (
		email TEXT NOT NULL COLLATE NOCASE,
		at    TEXT NOT NULL
	);
	CREATE INDEX sign_in_failures_email ON sign_in_failures (email, at);
	CREATE TABLE reset_links (
		token_hash TEXT PRIMARY KEY,
		login_id   INTEGER NOT NULL REFERENCES logins (id) ON DELETE CASCADE,
		expires_at TEXT NOT NULL
	);`
];

/** Open (or create) the server database and bring its layout up to date. ':memory:' in tests. */
export function openServerDb(path: string): ServerDB {
	if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
	const db = new Database(path);
	db.pragma('journal_mode = WAL');
	db.pragma('foreign_keys = ON');
	const done = db.pragma('user_version', { simple: true }) as number;
	for (let i = done; i < STEPS.length; i++) {
		db.transaction(() => {
			db.exec(STEPS[i]);
			db.pragma(`user_version = ${i + 1}`);
		})();
	}
	return db;
}
