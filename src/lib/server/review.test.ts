/** Month in review, with a made-up household. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from './db/index.ts';
import { monthBudget } from './budget/budget.ts';
import { setEverydayGroups } from './pace.ts';
import { addTag } from './tags.ts';
import { lastFinished, markReviewSeen, monthReview, reviewNote } from './review.ts';

let db: DB;
const TODAY = '2026-12-08';

function spend(date: string, category: number | null, amount: number, payee = 'Shop') {
	const id = db
		.prepare(
			`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source)
			 VALUES (1, ?, ?, ?, 'cleared', 'regular', 'manual')`
		)
		.run(date, payee, amount).lastInsertRowid;
	db.prepare(
		'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
	).run(id, category, amount);
}

beforeEach(() => {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1);
		INSERT INTO accounts (id, name, kind, on_budget) VALUES (1, 'Chequing', 'cash', 1);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES
		  (1, 'Bills', 0, 1), (2, 'Everyday', 0, 2), (3, 'Inflow', 0, 0);
		INSERT INTO categories (id, group_id, name, kind, sort) VALUES
		  (9, 3, 'Ready to Assign', 'ready_to_assign', 0),
		  (1, 1, 'Rent', 'regular', 1), (2, 2, 'Groceries', 'regular', 1),
		  (3, 2, 'Dining', 'regular', 2), (5, 2, 'Gifts', 'regular', 3);
		INSERT INTO settings (key, value) VALUES ('budget_start', '2026-10');
		INSERT INTO budget_assignments (month, category_id, amount) VALUES
		  ('2026-10', 1, 100000), ('2026-10', 2, 20000), ('2026-10', 3, 5000),
		  ('2026-11', 1, 100000), ('2026-11', 2, 20000), ('2026-11', 3, 5000), ('2026-11', 5, 1000);
	`);
	spend('2026-10-01', 9, 300000, 'Employer');
	spend('2026-10-01', 1, -100000, 'Landlord');
	spend('2026-10-10', 2, -15000);
	spend('2026-10-12', 3, -2000);
	spend('2026-11-01', 1, -100000, 'Landlord');
	spend('2026-11-05', 2, -16000);
	spend('2026-11-20', 2, -10000);
	spend('2026-11-15', 3, -7000, 'Bistro');
	spend('2026-11-18', 5, 500, 'Gift shop'); // a refund bigger than the month's spending
	spend('2026-11-25', null, -1200, 'Hardware'); // not categorised yet
});

it('reviews only finished months since the budget started', () => {
	expect(lastFinished('2026-12-01')).toBe('2026-11');
	expect(lastFinished('2027-01-31')).toBe('2026-12');
	expect(monthReview(db, '2026-12', TODAY)).toBeNull();
	expect(monthReview(db, '2026-09', TODAY)).toBeNull();
	db.exec(`DELETE FROM settings WHERE key = 'budget_start'`);
	expect(monthReview(db, '2026-11', TODAY)).toBeNull();
});

describe('November', () => {
	it("totals agree with the budget page's spending categories", () => {
		const r = monthReview(db, '2026-11', TODAY)!;
		const cats = monthBudget(db, '2026-11', TODAY)
			.groups.flatMap((g) => g.categories)
			.filter((c) => c.kind === 'regular');
		expect(r.spent).toBe(-cats.reduce((s, c) => s + c.activity, 0));
		expect(r.assigned).toBe(cats.reduce((s, c) => s + c.assigned, 0));
		expect(r).toMatchObject({ month: '2026-11', spent: 132500, assigned: 126000 });
	});

	it('lists categories that spent more than assigned, and whether they went below zero', () => {
		expect(monthReview(db, '2026-11', TODAY)!.over).toEqual([
			{
				key: 'c:2',
				name: 'Groceries',
				amount: 6000,
				assigned: 20000,
				spent: 26000,
				belowZero: true
			},
			{ key: 'c:3', name: 'Dining', amount: 2000, assigned: 5000, spent: 7000, belowZero: false }
		]);
	});

	it('shows where it went: groups, top categories, changes and largest purchases', () => {
		const r = monthReview(db, '2026-11', TODAY)!;
		expect(r.groups).toEqual([
			{ key: 'g:1', name: 'Bills', amount: 100000 },
			{ key: 'g:2', name: 'Everyday', amount: 32500 }
		]);
		expect(r.top.map((t) => [t.key, t.amount])).toEqual([
			['c:1', 100000],
			['c:2', 26000],
			['c:3', 7000]
		]);
		expect(r.changes).toEqual([
			{ key: 'c:2', name: 'Groceries', amount: 11000, before: 15000 },
			{ key: 'c:3', name: 'Dining', amount: 5000, before: 2000 },
			{ key: 'c:5', name: 'Gifts', amount: -500, before: 0 }
		]);
		expect(r.largest.map((t) => [t.payee, t.amount])).toEqual([
			['Landlord', 100000],
			['Shop', 16000],
			['Shop', 10000],
			['Bistro', 7000],
			['Hardware', 1200]
		]);
		expect(r.uncategorised).toBe(1200);
	});

	it('gives the everyday result once everyday groups are set', () => {
		expect(monthReview(db, '2026-11', TODAY)!.everyday).toBeNull();
		setEverydayGroups(db, [2]);
		expect(monthReview(db, '2026-11', TODAY)!.everyday).toEqual({ spent: 32500, budget: 26000 });
	});

	it('counts hidden categories, as the budget page does', () => {
		db.exec('UPDATE categories SET hidden = 1 WHERE id = 3');
		expect(monthReview(db, '2026-11', TODAY)!.spent).toBe(132500);
	});
});

it('has no changes to show for the first budget month', () => {
	expect(monthReview(db, '2026-10', TODAY)!.changes).toEqual([]);
});

describe('the Inbox note', () => {
	it('says the month just finished is ready, once', () => {
		expect(reviewNote(db, '2026-12-01')).toEqual({
			month: '2026-11',
			text: 'November in review is ready'
		});
		markReviewSeen(db, '2026-11');
		markReviewSeen(db, '2026-11');
		expect(reviewNote(db, '2026-12-01')).toBeNull();
	});

	it('only for a month that can be reviewed, and not for older ones', () => {
		expect(reviewNote(db, '2026-11-02')).toEqual({
			month: '2026-10',
			text: 'October in review is ready'
		});
		expect(reviewNote(db, '2026-10-15')).toBeNull(); // September is before the budget
		markReviewSeen(db, '2026-10');
		expect(reviewNote(db, '2026-11-02')).toBeNull();
		expect(reviewNote(db, '2026-12-08')).not.toBeNull(); // October seen; November still new
	});
});

it('lists the tags used in the month with their totals', () => {
	const ids = db
		.prepare(`SELECT id FROM transactions WHERE payee IN ('Bistro', 'Gift shop') ORDER BY date`)
		.pluck()
		.all() as number[];
	addTag(db, ids, 'Party');
	addTag(db, [1], 'Old'); // October only
	expect(monthReview(db, '2026-11', TODAY)!.tags).toMatchObject([
		{ name: 'Party', in: 500, out: 7000, net: -6500, count: 2 }
	]);
});
