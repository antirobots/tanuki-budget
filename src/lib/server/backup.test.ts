/** Tanuki's own backups, with a made-up household in a temporary folder. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type DB } from './db/index.ts';
import { backUpIfDue, backUpNow, backupStatus, listBackups, localDate, toPrune } from './backup.ts';

let dir: string;
let db: DB;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'tanuki-backup-'));
	db = openDb(join(dir, 'tanuki.db'));
	db.exec(`INSERT INTO accounts (id, name, kind, on_budget) VALUES (1, 'Chequing', 'cash', 1)`);
});

afterEach(() => {
	db.close();
	rmSync(dir, { recursive: true, force: true });
});

const at = (date: string, time = '01:00') => new Date(`${date}T${time}:00`);

function days(from: string, count: number): string[] {
	const out: string[] = [];
	const d = at(from, '12:00');
	for (let i = 0; i < count; i++) {
		out.push(localDate(d));
		d.setDate(d.getDate() + 1);
	}
	return out;
}

describe('toPrune', () => {
	it('keeps everything while there are 30 or fewer', () => {
		expect(toPrune(days('2026-11-01', 30))).toEqual([]);
	});

	it('keeps the newest 30 and the first copy of each month', () => {
		const all = days('2026-09-15', 90); // Sep 15 → Dec 13
		const gone = toPrune(all);
		const kept = all.filter((d) => !gone.includes(d));
		expect(kept).toContain('2026-09-15'); // first of September's copies
		expect(kept).toContain('2026-10-01');
		expect(kept).toContain('2026-11-01');
		expect(kept.filter((d) => d >= '2026-11-14')).toHaveLength(30);
		expect(kept).toHaveLength(33);
		expect(gone).toContain('2026-10-02');
	});
});

describe('backups', () => {
	const backups = () => join(dir, 'backups');

	it('copies the database so it can be opened on its own', () => {
		const made = backUpNow(db, backups(), at('2026-12-08'));
		expect(made.file).toBe('tanuki-2026-12-08.db');
		const copy = new Database(join(backups(), made.file), { readonly: true });
		expect(copy.prepare('SELECT name FROM accounts').pluck().all()).toEqual(['Chequing']);
		copy.close();
		expect(readdirSync(backups()).some((f) => f.endsWith('.partial'))).toBe(false);
	});

	it('makes one copy a day', () => {
		expect(backUpIfDue(db, backups(), at('2026-12-08', '00:05'))).not.toBeNull();
		expect(backUpIfDue(db, backups(), at('2026-12-08', '23:50'))).toBeNull();
		expect(backUpIfDue(db, backups(), at('2026-12-09', '00:05'))?.date).toBe('2026-12-09');
		expect(listBackups(backups()).map((b) => b.date)).toEqual(['2026-12-09', '2026-12-08']);
	});

	it('tidies old copies but leaves other files alone', () => {
		for (const d of days('2026-10-02', 40)) backUpNow(db, backups(), at(d));
		writeFileSync(join(backups(), 'tanuki-before-something.db'), '');
		backUpNow(db, backups(), at('2026-11-11'));
		const dates = listBackups(backups()).map((b) => b.date);
		expect(dates).toHaveLength(31); // 30 newest (Oct 13 → Nov 11) + Oct 2, first of October
		expect(dates).toContain('2026-10-02');
		expect(existsSync(join(backups(), 'tanuki-before-something.db'))).toBe(true);
	});

	it('says when the last copy was made, and warns when there is none recent', () => {
		expect(backupStatus(backups()).stale).toBe(true);
		backUpNow(db, backups());
		const now = backupStatus(backups());
		expect(now.count).toBe(1);
		expect(now.stale).toBe(false);
		const later = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
		expect(backupStatus(backups(), later).stale).toBe(true);
	});
});

describe('before an update', () => {
	it('runs only when a database with data has migrations waiting', () => {
		const calls: string[] = [];
		const hook = (_d: DB, first: string) => calls.push(first);
		const fresh = join(dir, 'fresh.db');
		openDb(fresh, hook).close(); // brand new: nothing worth keeping
		openDb(fresh, hook).close(); // up to date: nothing changes
		expect(calls).toEqual([]);

		// A database that has been in use, with migrations still to run.
		const used = join(dir, 'used.db');
		const d = new Database(used);
		d.exec(`CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
			INSERT INTO schema_migrations VALUES ('000_earlier.sql', '2026-01-01')`);
		d.close();
		openDb(used, hook).close();
		expect(calls).toHaveLength(1);
		expect(calls[0]).toMatch(/^001_.*\.sql$/);
	});
});
