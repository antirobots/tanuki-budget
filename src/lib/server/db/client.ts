import { AsyncLocalStorage } from 'node:async_hooks';
import { basename, dirname, join } from 'node:path';
import { migrate, openDb, type BeforeMigrate, type DB } from './index.ts';
import { backupDir, copyDatabase, localDate } from '../backup.ts';
import { openServerDb, type ServerDB } from '../auth/server-db.ts';
import { householdFiles } from '../auth/auth.ts';

/** The first household's database file: TANUKI_DB, default data/tanuki.db. */
export const dbPath = () => process.env.TANUKI_DB || 'data/tanuki.db';

/** The folder holding the household databases and the server database. */
export const dataDir = () => dirname(dbPath());

/** The file name the first household's database is listed under in the server database. */
export const firstHouseholdFile = () => basename(dbPath());

/** Before an update changes a database's layout, keep a copy of it as it was. */
const copyFirst =
	(file: string): BeforeMigrate =>
	(d, first) =>
		copyDatabase(
			d,
			join(
				backupDir(dbPath()),
				`${file.replace(/\.db$/, '')}-before-update-${localDate()}-${first.replace(/\.sql$/, '')}.db`
			)
		);

const open = new Map<string, DB>();

/** A household's database, by its file name in the data folder. Opened once, then kept. */
export function householdDb(file: string): DB {
	const path = join(dataDir(), basename(file));
	let db = open.get(path);
	if (!db) {
		db = openDb(path, copyFirst(basename(file)));
		open.set(path, db);
	}
	// While developing, the app keeps running as code changes: pick up new migrations
	// without a restart. (A deployed app opens the database fresh when it starts.)
	else if (import.meta.env.DEV) migrate(db, copyFirst(basename(file)));
	return db;
}

/**
 * Which household a request works on. hooks.server.ts sets it after checking the
 * sign-in; null on pages that are open without one (sign-in, setup), where no household's
 * data may be read.
 */
const requestHousehold = new AsyncLocalStorage<{ db: DB | null }>();

export function withHousehold<T>(db: DB | null, run: () => T): T {
	return requestHousehold.run({ db }, run);
}

export class NoHousehold extends Error {}

/**
 * The signed-in household's database. Pages call this. Outside a request (tests,
 * scripts), it's the first household's.
 */
export function getDb(): DB {
	const store = requestHousehold.getStore();
	if (store) {
		if (!store.db) throw new NoHousehold('No household for a page that is open without sign-in.');
		return store.db;
	}
	return householdDb(firstHouseholdFile());
}

let server: ServerDB | undefined;

/** The server database (logins and households): TANUKI_SERVER_DB, default data/server.db. */
export function getServerDb(): ServerDB {
	server ??= openServerDb(process.env.TANUKI_SERVER_DB || join(dataDir(), 'server.db'));
	return server;
}

/** Every household's database file. Before setup, the existing one. */
export function allHouseholdFiles(): string[] {
	const files = householdFiles(getServerDb());
	return files.length ? files : [firstHouseholdFile()];
}
