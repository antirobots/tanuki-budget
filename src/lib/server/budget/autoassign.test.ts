/** Auto-assign and notes (D8), with a made-up budget that has imported history. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from '../db/index.ts';
import { autoAssign, categoryHistory } from './autoassign.ts';
import { monthBudget, setAssigned, setCategoryNote, setMonthNote, startBudget } from './budget.ts';

let db: DB;
const CAT = { rta: 1, groceries: 2, fun: 3, hidden: 4 };

beforeEach(() => {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO accounts (id, name, kind, on_budget) VALUES (1, 'Chequing', 'cash', 1), (2, 'Card', 'credit', 1);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Inflow', 0, 0), (2, 'Everyday', 0, 1), (3, 'Cards', 0, 2);
		INSERT INTO categories (id, group_id, name, kind, account_id, hidden, sort) VALUES
		  (1, 1, 'Ready to Assign', 'ready_to_assign', NULL, 0, 0),
		  (2, 2, 'Groceries', 'regular', NULL, 0, 1),
		  (3, 2, 'Fun', 'regular', NULL, 0, 2),
		  (4, 2, 'Old', 'regular', NULL, 1, 3),
		  (5, 3, 'Card', 'card_payment', 2, 0, 1);
		-- Imported history: Groceries got 300 and 500 assigned, 200 and 400 spent.
		INSERT INTO ynab_plan_history VALUES
		  ('2026-01', 2, 30000, -20000, 10000),
		  ('2026-02', 2, 50000, -40000, 20000),
		  ('2026-03', 2, 0, 0, 20000);
		INSERT INTO transactions (id, account_id, date, amount, cleared, kind, source)
		  VALUES (1, 1, '2026-02-01', 500000, 'cleared', 'regular', 'manual');
		INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (1, 1, 500000);
	`);
	startBudget(db, '2026-03');
});

let id = 100;
function spend(date: string, category: number, amount: number, account = 1) {
	id++;
	db.prepare(
		`INSERT INTO transactions (id, account_id, date, amount, cleared, kind, source)
		 VALUES (?, ?, ?, ?, 'cleared', 'regular', 'manual')`
	).run(id, account, date, amount);
	db.prepare(
		'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
	).run(id, category, amount);
}

const cat = (month: string, c: number) =>
	monthBudget(db, month)
		.groups.flatMap((g) => g.categories)
		.find((x) => x.id === c)!;

describe('auto-assign', () => {
	it('uses the imported history before the start, and Tanuki after', () => {
		// Months with figures: January and February (imported), March (Tanuki's first).
		// March: 600 assigned, 450 spent.
		setAssigned(db, '2026-03', CAT.groceries, 60000);
		spend('2026-03-10', CAT.groceries, -45000);
		const h = categoryHistory(db, '2026-04').get(CAT.groceries)!;
		expect(h).toEqual({
			lastAssigned: 60000,
			lastSpent: 45000,
			avgAssigned: Math.round((30000 + 50000 + 60000) / 3),
			avgSpent: Math.round((20000 + 40000 + 45000) / 3)
		});
	});

	it('sets Assigned for every visible spending category, or just the chosen ones', () => {
		setAssigned(db, '2026-03', CAT.groceries, 60000);
		setAssigned(db, '2026-03', CAT.fun, 10000);
		expect(autoAssign(db, '2026-04', 'lastAssigned', null)).toEqual({ count: 2, change: 70000 });
		expect(cat('2026-04', CAT.groceries).assigned).toBe(60000);
		expect(autoAssign(db, '2026-04', 'resetAssigned', [CAT.fun])).toEqual({
			count: 1,
			change: -10000
		});
		expect(cat('2026-04', CAT.groceries).assigned).toBe(60000);
		expect(cat('2026-04', CAT.fun).assigned).toBe(0);
	});

	it('"underfunded" also covers overspending, even without a target', () => {
		setAssigned(db, '2026-03', CAT.fun, 8210);
		spend('2026-03-05', CAT.fun, -14210);
		expect(cat('2026-03', CAT.fun).available).toBe(-6000);
		expect(autoAssign(db, '2026-03', 'underfunded', [CAT.fun])).toEqual({ count: 1, change: 6000 });
		expect(cat('2026-03', CAT.fun)).toMatchObject({ assigned: 14210, available: 0 });
	});

	it('"reset available" brings Available to zero', () => {
		setAssigned(db, '2026-03', CAT.fun, 10000);
		spend('2026-03-05', CAT.fun, -2500);
		autoAssign(db, '2026-03', 'resetAvailable', [CAT.fun]);
		expect(cat('2026-03', CAT.fun)).toMatchObject({ assigned: 2500, available: 0 });
	});

	it('leaves hidden categories and card payments alone unless chosen', () => {
		setAssigned(db, '2026-03', CAT.hidden, 5000);
		autoAssign(db, '2026-03', 'resetAssigned', null);
		expect(cat('2026-03', CAT.hidden).assigned).toBe(5000);
	});
});

describe('the month and its categories', () => {
	it('splits spending between cash and credit, and counts what is assigned ahead', () => {
		spend('2026-03-02', CAT.fun, -1000);
		spend('2026-03-03', CAT.fun, -2500, 2);
		expect(cat('2026-03', CAT.fun)).toMatchObject({ activity: -3500, onCredit: -2500 });
		setAssigned(db, '2026-05', CAT.fun, 7000);
		expect(monthBudget(db, '2026-03').assignedLater).toBe(7000);
	});

	it('keeps a note on a category and one on each month', () => {
		setCategoryNote(db, CAT.groceries, '  Costco run every other week ');
		setMonthNote(db, '2026-03', 'Tax refund due');
		expect(cat('2026-03', CAT.groceries).note).toBe('Costco run every other week');
		expect(monthBudget(db, '2026-03').note).toBe('Tax refund due');
		expect(monthBudget(db, '2026-04').note).toBe('');
		setCategoryNote(db, CAT.groceries, '   ');
		expect(cat('2026-03', CAT.groceries).note).toBe('');
	});
});
