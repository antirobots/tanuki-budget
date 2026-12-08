/** Spending pace, with a made-up household. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from './db/index.ts';
import {
	EVERYDAY_SETTING,
	everydayChoices,
	everydayGroups,
	setEverydayGroups,
	spendingPace
} from './pace.ts';

let db: DB;

function spend(date: string, category: number, amount: number, account = 1, lineAmount = amount) {
	const id = db
		.prepare(
			`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source, partner_share)
			 VALUES (?, ?, 'Shop', ?, 'cleared', 'regular', 'manual', ?)`
		)
		.run(account, date, amount, amount - lineAmount).lastInsertRowid;
	db.prepare(
		'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
	).run(id, category, lineAmount);
}

beforeEach(() => {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Card', 'credit', 1, 'split', 'sam', 50);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES
		  (1, 'Bills', 0, 1), (2, 'Everyday', 0, 2), (3, 'Cards', 0, 3);
		INSERT INTO categories (id, group_id, name, sort) VALUES
		  (1, 1, 'Rent', 1), (2, 2, 'Groceries', 1), (3, 2, 'Dining', 2);
		INSERT INTO categories (id, group_id, name, kind, account_id, sort) VALUES
		  (4, 3, 'Card', 'card_payment', 2, 1);
		INSERT INTO settings (key, value) VALUES ('budget_start', '2026-09');
		INSERT INTO budget_assignments (month, category_id, amount) VALUES
		  ('2026-12', 1, 100000), ('2026-12', 2, 20000), ('2026-12', 3, 11000);
	`);
	spend('2026-09-01', 2, -3000);
	spend('2026-10-01', 2, -6000);
	spend('2026-10-31', 3, -300);
	spend('2026-11-01', 2, -9000);
	spend('2026-12-02', 2, -5000);
	spend('2026-12-05', 3, -3000);
	spend('2026-12-06', 1, -100000);
	spend('2026-12-07', 2, 1000); // a refund
});

it('is off until a group is marked everyday', () => {
	expect(spendingPace(db, '2026-12', '2026-12-08')).toBeNull();
});

describe('with an everyday group', () => {
	beforeEach(() => setEverydayGroups(db, [2]));

	it('counts everyday spending day by day against the budget so far', () => {
		const p = spendingPace(db, '2026-12', '2026-12-08')!;
		expect(p).toMatchObject({
			days: 31,
			through: 8,
			budget: 31000,
			spent: 7000,
			budgetSoFar: 8000,
			ahead: -1000,
			perDayLeft: 1000,
			final: false
		});
		expect(p.spentByDay).toEqual([0, 5000, 5000, 5000, 8000, 8000, 7000, 7000]);
	});

	it('averages the last 3 months for the usual line, a short month holding its total', () => {
		const u = spendingPace(db, '2026-12', '2026-12-08')!.usualByDay!;
		expect(u).toHaveLength(31);
		expect(u[0]).toBe(6000);
		expect(u[29]).toBe(6000);
		expect(u[30]).toBe(6100);
	});

	it('counts your part on a shared card', () => {
		spend('2026-12-03', 2, -4000, 2, -2000);
		expect(spendingPace(db, '2026-12', '2026-12-08')!.spent).toBe(9000);
	});

	it('gives a finished month its final result', () => {
		const p = spendingPace(db, '2026-11', '2026-12-08')!;
		expect(p).toMatchObject({ through: 30, spent: 9000, budget: 0, perDayLeft: null, final: true });
	});

	it('shows nothing for months to come, and no budget before the budget started', () => {
		expect(spendingPace(db, '2027-01', '2026-12-08')).toBeNull();
		expect(spendingPace(db, '2026-08', '2026-12-08')!.budget).toBeNull();
	});

	it('handles refunds ahead of spending, nothing assigned and the last day', () => {
		expect(spendingPace(db, '2026-12', '2026-12-01')!.spent).toBe(0);
		spend('2026-12-01', 3, 2500); // a refund on day 1
		expect(spendingPace(db, '2026-12', '2026-12-01')!.spentByDay).toEqual([-2500]);
		expect(spendingPace(db, '2026-12', '2026-12-31')!.perDayLeft).toBe(31000 - 4500);
		db.exec('DELETE FROM budget_assignments');
		expect(spendingPace(db, '2026-12', '2026-12-08')).toMatchObject({ budget: 0, perDayLeft: 0 });
	});

	it('uses only months that have history for the usual line', () => {
		db.exec(`DELETE FROM transaction_lines WHERE transaction_id IN
		           (SELECT id FROM transactions WHERE date < '2026-11-01')`);
		db.exec(`DELETE FROM transactions WHERE date < '2026-11-01'`);
		expect(spendingPace(db, '2026-12', '2026-12-08')!.usualByDay![0]).toBe(9000);
		db.exec(`DELETE FROM transaction_lines WHERE transaction_id IN
		           (SELECT id FROM transactions WHERE date < '2026-12-01')`);
		db.exec(`DELETE FROM transactions WHERE date < '2026-12-01'`);
		expect(spendingPace(db, '2026-12', '2026-12-08')!.usualByDay).toBeNull();
	});
});

describe('fixes from review', () => {
	beforeEach(() => setEverydayGroups(db, [2]));

	it('leaves a first month that starts part way through out of the usual line', () => {
		db.exec(`DELETE FROM transaction_lines WHERE transaction_id IN
		           (SELECT id FROM transactions WHERE date < '2026-11-01')`);
		db.exec(`DELETE FROM transactions WHERE date < '2026-11-01'`);
		spend('2026-10-20', 2, -500); // history starts on Oct 20
		expect(spendingPace(db, '2026-12', '2026-12-08')!.usualByDay![0]).toBe(9000);
	});

	it('stops counting a group once it is hidden, as Settings no longer lists it', () => {
		db.exec('UPDATE category_groups SET hidden = 1 WHERE id = 2');
		expect(everydayGroups(db)).toEqual([]);
		expect(spendingPace(db, '2026-12', '2026-12-08')).toBeNull();
	});
});

describe('the everyday setting', () => {
	it('lists groups with spending categories and keeps only real ones', () => {
		setEverydayGroups(db, [2, 99]);
		expect(everydayGroups(db)).toEqual([2]);
		expect(everydayChoices(db).map((g) => [g.name, g.everyday])).toEqual([
			['Bills', false],
			['Everyday', true]
		]);
		db.prepare(`UPDATE settings SET value = 'nonsense' WHERE key = ?`).run(EVERYDAY_SETTING);
		expect(everydayGroups(db)).toEqual([]);
	});
});
