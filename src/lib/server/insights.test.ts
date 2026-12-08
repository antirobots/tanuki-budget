/** Insights, with a made-up household: me, partner Sam, a chequing account and a shared card. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from './db/index.ts';
import { ageOfMoney, income, rangeBefore, spending, transactionsFor } from './insights.ts';
import { periodOf } from '../period.ts';

let db: DB;
let nextId = 1;

function txn(
	account: number,
	date: string,
	payee: string,
	amount: number,
	lines: [number | null, number][],
	kind = 'regular'
) {
	const id = nextId++;
	db.prepare(
		`INSERT INTO transactions (id, account_id, date, payee, amount, cleared, kind, source, approved)
		 VALUES (?, ?, ?, ?, ?, 'cleared', ?, 'manual', 1)`
	).run(id, account, date, payee, amount, kind);
	for (const [cat, a] of lines)
		db.prepare(
			'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
		).run(id, cat, a);
	return id;
}

beforeEach(() => {
	nextId = 1;
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Card', 'credit', 1, 'split', 'sam', 50),
		  (3, 'Brokerage', 'investment', 0, NULL, NULL, NULL);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Inflow', 0, 0), (2, 'Everyday', 0, 1), (3, 'Cards', 0, 2);
		INSERT INTO categories (id, group_id, name, kind, sort) VALUES
		  (1, 1, 'Ready to Assign', 'ready_to_assign', 0),
		  (2, 2, 'Groceries', 'regular', 1),
		  (3, 2, 'Fun', 'regular', 2),
		  (4, 3, 'Card', 'card_payment', 3);
	`);
	txn(1, '2026-01-01', 'Pay', 100000, [[1, 100000]]);
	txn(1, '2026-01-10', 'Market', -6000, [[2, -6000]]);
	// On the shared card: $40 dinner, my half is $20.
	txn(2, '2026-01-12', 'Dinner', -4000, [[3, -2000]]);
	// A refund, and spending not yet given a category.
	txn(1, '2026-01-15', 'Market', 1000, [[2, 1000]]);
	txn(1, '2026-01-20', 'Mystery', -500, [[null, -500]]);
	txn(1, '2026-02-01', 'Pay', 100000, [[1, 100000]]);
	txn(1, '2026-02-05', 'Market', -3000, [[2, -3000]]);
	// Not spending: a tracking account, and a card payment.
	txn(3, '2026-01-05', 'Fee', -999, []);
	txn(1, '2026-02-10', 'Card payment', -2000, [[4, -2000]], 'transfer');
});

describe('insights', () => {
	it('counts your part of spending by category, refunds taken off', () => {
		const jan = spending(db, { from: '2026-01', to: '2026-01' });
		const by = Object.fromEntries(jan.map((c) => [c.category, c.amount]));
		expect(by).toEqual({ Groceries: 5000, Fun: 2000, Uncategorised: 500 });
		expect(spending(db, { from: '2026-01', to: '2026-02' }).reduce((s, c) => s + c.amount, 0)).toBe(
			10500
		);
	});

	it('counts income as money to Ready to Assign, by payee', () => {
		expect(income(db, { from: '2026-01', to: '2026-02' })).toEqual([
			{ month: '2026-01', payee: 'Pay', amount: 100000 },
			{ month: '2026-02', payee: 'Pay', amount: 100000 }
		]);
	});

	it('lists the transactions behind a category, newest first', () => {
		const rows = transactionsFor(
			db,
			{ from: '2026-01', to: '2026-02' },
			{ kind: 'category', id: 2 }
		);
		expect(rows.map((r) => [r.date, r.amount])).toEqual([
			['2026-02-05', 3000],
			['2026-01-15', -1000],
			['2026-01-10', 6000]
		]);
	});

	it('works out the age of money from the oldest money in', () => {
		const age = ageOfMoney(db, '2026-02-28');
		// Jan 10: 9 days; Jan 12: 11; Jan 20: 19; Feb 5: still January's pay, 35 days.
		expect(age.map((p) => p.date)).toEqual([
			'2026-01-10',
			'2026-01-12',
			'2026-01-20',
			'2026-02-05'
		]);
		expect(age.at(-1)!.days).toBe(Math.round((9 + 11 + 19 + 35) / 4));
	});

	it('reads periods from the address, with the one before', () => {
		const at = (q: string) => periodOf(new URL(`http://x/?${q}`), '2026-12-06', '2025-01', '1m');
		expect(at('')).toMatchObject({ from: '2026-12', to: '2026-12', label: 'Dec 2026', next: null });
		expect(at('period=3m&to=2026-06')).toMatchObject({
			from: '2026-04',
			to: '2026-06',
			label: 'Apr – Jun 2026'
		});
		expect(at('period=3m&to=2026-06').next).toContain('to=2026-09');
		expect(at('period=year')).toMatchObject({ from: '2025-01', to: '2025-12', label: '2025' });
		expect(at('period=ytd')).toMatchObject({ from: '2026-01', to: '2026-12' });
		expect(at('period=all')).toMatchObject({ from: '2025-01', prev: null });
		expect(rangeBefore({ from: '2026-04', to: '2026-06' })).toEqual({
			from: '2026-01',
			to: '2026-03'
		});
	});
});
