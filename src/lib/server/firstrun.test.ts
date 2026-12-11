/** First-run setup for a new install, with nothing in the database to start with. */
import { beforeEach, describe, expect, it } from 'vitest';
import { monthBudget } from './budget/budget.ts';
import { openDb, type DB } from './db/index.ts';
import { isFreshInstall, seedFirstRun, STARTER_GROUPS } from './firstrun.ts';

const TODAY = '2026-12-11';
let db: DB;

beforeEach(() => {
	db = openDb(':memory:');
});

const counts = () =>
	['people', 'accounts', 'category_groups', 'categories', 'settings', 'budget_openings'].map((t) =>
		db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get()
	);

describe('first-run setup', () => {
	it('is fresh until something is set up', () => {
		expect(isFreshInstall(db)).toBe(true);
		seedFirstRun(db, 'Sam', TODAY);
		expect(isFreshInstall(db)).toBe(false);
	});

	it('makes you, Ready to Assign, the starter list, and starts this month', () => {
		expect(seedFirstRun(db, ' Sam ', TODAY)).toBe(true);
		expect(db.prepare('SELECT id, name, is_self FROM people').all()).toEqual([
			{ id: 'me', name: 'Sam', is_self: 1 }
		]);
		expect(
			db.prepare(`SELECT COUNT(*) FROM categories WHERE kind = 'ready_to_assign'`).pluck().get()
		).toBe(1);
		const groups = db
			.prepare(
				`SELECT g.name AS name, GROUP_CONCAT(c.name, '|') AS cats FROM category_groups g
				 JOIN categories c ON c.group_id = g.id WHERE c.kind = 'regular'
				 GROUP BY g.id ORDER BY g.sort`
			)
			.all();
		expect(groups).toEqual(
			STARTER_GROUPS.map((g) => ({ name: g.name, cats: g.categories.join('|') }))
		);
		expect(db.prepare(`SELECT value FROM settings WHERE key = 'budget_start'`).pluck().get()).toBe(
			'2026-12'
		);
		expect(db.prepare(`SELECT value FROM settings WHERE key = 'guide'`).pluck().get()).toBe('on');
		const month = monthBudget(db, '2026-12', TODAY);
		expect(month.readyToAssign).toBe(0);
		expect(month.groups.length).toBeGreaterThanOrEqual(STARTER_GROUPS.length);
		expect(month.groups.flatMap((g) => g.categories).every((c) => c.available === 0)).toBe(true);
	});

	it('uses a placeholder name when none is given', () => {
		seedFirstRun(db, '  ', TODAY);
		expect(db.prepare('SELECT name FROM people').pluck().get()).toBe('Me');
	});

	it('does nothing the second time', () => {
		seedFirstRun(db, 'Sam', TODAY);
		const before = counts();
		expect(seedFirstRun(db, 'Sam', TODAY)).toBe(false);
		expect(counts()).toEqual(before);
	});

	it('never touches a database that already has an account or a category', () => {
		db.exec(`INSERT INTO accounts (name, kind, on_budget) VALUES ('Chequing', 'cash', 1)`);
		expect(isFreshInstall(db)).toBe(false);
		expect(seedFirstRun(db, 'Sam', TODAY)).toBe(false);
		expect(counts()).toEqual([0, 1, 0, 0, 0, 0]);

		const other = openDb(':memory:');
		other.exec(
			`INSERT INTO category_groups (name, sort) VALUES ('Bills', 0);
			 INSERT INTO categories (group_id, name, sort) VALUES (1, 'Rent', 0)`
		);
		expect(seedFirstRun(other, 'Sam', TODAY)).toBe(false);
		expect(other.prepare('SELECT COUNT(*) FROM people').pluck().get()).toBe(0);
	});
});
