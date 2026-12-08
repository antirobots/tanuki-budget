import Database from 'better-sqlite3';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_STEPS } from './steps.ts';
import { ensureUndoTriggers } from '../undo.ts';

export type DB = Database.Database;

/**
 * The migration files, name → SQL. Inside the app (dev server, tests, the built app) Vite
 * bundles them into the code, so the built app needs no files beside it. Scripts run with
 * tsx have no Vite, so they read the folder instead.
 */
function migrationFiles(): Map<string, string> {
	let bundled: Record<string, string> | undefined;
	try {
		bundled = import.meta.glob<string>('./migrations/*.sql', {
			query: '?raw',
			import: 'default',
			eager: true
		});
	} catch {
		bundled = undefined;
	}
	if (bundled) {
		return new Map(Object.entries(bundled).map(([path, sql]) => [basename(path), sql]));
	}
	const dir = join(dirname(fileURLToPath(import.meta.url)), 'migrations');
	return new Map(
		readdirSync(dir)
			.filter((f) => f.endsWith('.sql'))
			.map((f) => [f, readFileSync(join(dir, f), 'utf8')])
	);
}

/**
 * Runs once before migrations change a database that already has data, given the first
 * migration about to run (the app uses it to take a backup copy first).
 */
export type BeforeMigrate = (db: DB, first: string) => void;

/** Open (or create) a database and bring its schema up to date. Use ':memory:' in tests. */
export function openDb(path: string, beforeMigrate?: BeforeMigrate): DB {
	if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
	const db = new Database(path);
	db.pragma('journal_mode = WAL');
	db.pragma('foreign_keys = ON');
	migrate(db, beforeMigrate);
	ensureUndoTriggers(db);
	return db;
}

export function migrate(db: DB, beforeMigrate?: BeforeMigrate) {
	db.exec(
		'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)'
	);
	const applied = new Set(
		db.prepare('SELECT name FROM schema_migrations').pluck().all() as string[]
	);
	const all = migrationFiles();
	const files = [...all.keys()].sort();
	const pending = files.filter((f) => !applied.has(f));
	if (pending.length && applied.size) beforeMigrate?.(db, pending[0]);
	let changed = false;
	for (const file of pending) {
		changed = true;
		const sql = all.get(file)!;
		// A migration that rebuilds a table runs with foreign keys off (they can't be
		// switched inside a transaction), and every reference is checked before it commits.
		const keysOff = sql.startsWith('-- tanuki: foreign_keys off');
		const keysWereOn = db.pragma('foreign_keys', { simple: true }) === 1;
		if (keysOff) db.pragma('foreign_keys = OFF');
		try {
			db.transaction(() => {
				db.exec(sql);
				DATA_STEPS[file]?.(db);
				if (keysOff && (db.pragma('foreign_key_check') as unknown[]).length)
					throw new Error(`${file} left broken references`);
				db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
					file,
					new Date().toISOString()
				);
			})();
		} finally {
			if (keysOff && keysWereOn) db.pragma('foreign_keys = ON');
		}
	}
	// A migration may have rebuilt a table (and so dropped its undo triggers).
	if (changed) ensureUndoTriggers(db);
}
