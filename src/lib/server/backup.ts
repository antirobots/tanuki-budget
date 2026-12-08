/**
 * Tanuki's own backups (DESIGN.md D14): one copy of the database a day, kept for 30 days,
 * and the first copy of every month kept for good. A copy is also taken before an update
 * changes the database's layout (migrations), so a bad update can always be rolled back.
 *
 * Copies are whole SQLite files (VACUUM INTO): consistent even while the app is in use,
 * and restored by stopping the app and putting the copy in place of tanuki.db.
 */
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DB } from './db/index.ts';

/** Daily copies kept. */
export const KEEP_DAYS = 30;

/** Daily copies are named by their date: tanuki-2026-12-08.db. */
const DAILY = /^tanuki-(\d{4}-\d{2}-\d{2})\.db$/;

/** Where copies go: TANUKI_BACKUP_DIR, or a "backups" folder next to the database. */
export function backupDir(dbPath = process.env.TANUKI_DB || 'data/tanuki.db'): string {
	return process.env.TANUKI_BACKUP_DIR || join(dirname(dbPath), 'backups');
}

/** Today's date where the server is (set TZ in a container), as YYYY-MM-DD. */
export function localDate(now = new Date()): string {
	const p = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/**
 * Copy the database to `path`, then check the copy opens and is sound before it takes
 * the name, so a half-written or broken file never looks like a good backup.
 */
export function copyDatabase(db: DB, path: string) {
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.partial`;
	rmSync(temp, { force: true });
	db.prepare('VACUUM INTO ?').run(temp);
	const copy = new Database(temp, { readonly: true });
	try {
		const result = copy.pragma('quick_check', { simple: true });
		if (result !== 'ok') throw new Error(`Backup copy failed its check: ${result}`);
	} finally {
		copy.close();
	}
	renameSync(temp, path);
}

export interface BackupCopy {
	date: string;
	file: string;
	bytes: number;
}

/** The daily copies in `dir`, newest first. Other files there are left alone. */
export function listBackups(dir: string): BackupCopy[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.map((file) => ({ file, m: DAILY.exec(file) }))
		.filter((f): f is { file: string; m: RegExpExecArray } => f.m !== null)
		.map(({ file, m }) => ({ date: m[1], file, bytes: statSync(join(dir, file)).size }))
		.sort((a, b) => b.date.localeCompare(a.date));
}

/** Which daily copies to delete: all but the newest 30 and the first of each month. */
export function toPrune(dates: string[], keepDays = KEEP_DAYS): string[] {
	const newestFirst = [...dates].sort().reverse();
	const keep = new Set(newestFirst.slice(0, keepDays));
	const firstOfMonth = new Map<string, string>();
	for (const d of [...newestFirst].reverse()) {
		if (!firstOfMonth.has(d.slice(0, 7))) firstOfMonth.set(d.slice(0, 7), d);
	}
	for (const d of firstOfMonth.values()) keep.add(d);
	return newestFirst.filter((d) => !keep.has(d));
}

/** Make today's copy (replacing an earlier one from today), then tidy old ones. */
export function backUpNow(db: DB, dir: string, now = new Date()): BackupCopy {
	const date = localDate(now);
	const file = `tanuki-${date}.db`;
	copyDatabase(db, join(dir, file));
	for (const old of toPrune(listBackups(dir).map((b) => b.date))) {
		rmSync(join(dir, `tanuki-${old}.db`), { force: true });
	}
	return listBackups(dir).find((b) => b.date === date)!;
}

/** The nightly job: a copy if there isn't one for today yet. Returns it, or null. */
export function backUpIfDue(db: DB, dir: string, now = new Date()): BackupCopy | null {
	const today = localDate(now);
	if (listBackups(dir).some((b) => b.date === today)) return null;
	return backUpNow(db, dir, now);
}

export interface BackupStatus {
	dir: string;
	/** When the newest copy was written (ISO), or null if there are none. */
	lastAt: string | null;
	count: number;
	/** No copy in the last two days: something is wrong. */
	stale: boolean;
}

export function backupStatus(dir: string, now = new Date()): BackupStatus {
	const copies = listBackups(dir);
	const newest = copies[0];
	const lastAt = newest ? statSync(join(dir, newest.file)).mtime.toISOString() : null;
	const twoDays = 2 * 24 * 60 * 60 * 1000;
	return {
		dir,
		lastAt,
		count: copies.length,
		stale: !lastAt || now.getTime() - Date.parse(lastAt) > twoDays
	};
}
