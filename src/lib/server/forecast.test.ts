/** Look ahead, with a made-up household: me, partner Sam, two chequing accounts, cards, a pot. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from './db/index.ts';
import { forecast, setWarnBelow, warnBelow, DEFAULT_WARN } from './forecast.ts';
import { saveSchedule } from './scheduled.ts';

let db: DB;
let nextId = 1;
const TODAY = '2026-12-06';
const A = { chequing: 1, savings: 2, card: 3, shared: 4, pot: 5, wallet: 6 };

function txn(account: number, date: string, amount: number, share = 0) {
	const id = nextId++;
	db.prepare(
		`INSERT INTO transactions (id, account_id, date, payee, amount, cleared, kind, partner_share, source)
		 VALUES (?, ?, ?, 'x', ?, 'cleared', 'regular', ?, 'manual')`
	).run(id, account, date, amount, share);
	return id;
}
/** A card payment: `amount` from `from` onto `card`. */
function payCard(from: number, card: number, date: string, amount: number) {
	const a = txn(from, date, -amount);
	const b = txn(card, date, amount);
	db.prepare(`UPDATE transactions SET kind = 'transfer', transfer_peer_id = ? WHERE id = ?`).run(
		b,
		a
	);
	db.prepare(`UPDATE transactions SET kind = 'transfer', transfer_peer_id = ? WHERE id = ?`).run(
		a,
		b
	);
}
const base = { payee: 'x', categoryId: 2, every: 1, unit: 'month' as const };
const named = (name: string) => forecast(db, TODAY).accounts.find((a) => a.name === name)!;
const at = (name: string, date: string) => {
	const f = forecast(db, TODAY);
	return f.accounts.find((a) => a.name === name)!.days[f.dates.indexOf(date)];
};

beforeEach(() => {
	nextId = 1;
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Savings', 'cash', 1, NULL, NULL, NULL),
		  (3, 'Card', 'credit', 1, NULL, NULL, NULL),
		  (4, 'Shared card', 'credit', 1, 'split', 'sam', 50),
		  (5, 'Pot', 'cash', 1, 'pot', 'sam', 50),
		  (6, 'Wallet', 'cash', 1, NULL, NULL, NULL);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Everyday', 0, 1);
		INSERT INTO categories (id, group_id, name, sort) VALUES (1, 1, 'Ready to Assign', 0), (2, 1, 'Bills', 1);
		UPDATE categories SET kind = 'ready_to_assign' WHERE id = 1;
	`);
	txn(A.chequing, '2026-11-01', 500000);
	txn(A.savings, '2026-11-01', 200000);
	txn(A.pot, '2026-11-01', 150000);
	txn(A.wallet, '2026-11-01', 4000);
});

describe('look ahead', () => {
	it('moves each account by what is scheduled, transfers on both sides', () => {
		saveSchedule(db, {
			...base,
			accountId: A.chequing,
			nextDate: '2026-12-15',
			payee: 'Pay',
			amount: 300000
		});
		saveSchedule(db, {
			...base,
			accountId: A.chequing,
			nextDate: '2026-12-20',
			amount: -100000,
			categoryId: null,
			transferAccountId: A.pot
		});
		expect(at('Chequing', '2026-12-14')).toBe(500000);
		expect(at('Chequing', '2026-12-15')).toBe(800000);
		expect(at('Chequing', '2026-12-20')).toBe(700000);
		expect(at('Pot', '2026-12-20')).toBe(250000);
		// Monthly, so three times in 90 days.
		expect(named('Chequing').days.at(-1)).toBe(500000 + 3 * 300000 - 3 * 100000);
	});

	it("estimates a card's payment on your usual day, from the account you used last", () => {
		// $300 of earlier charges, paid off; then $300 more that's owed now.
		txn(A.card, '2026-09-01', -30000);
		payCard(A.chequing, A.card, '2026-09-21', 10000);
		payCard(A.chequing, A.card, '2026-10-22', 10000);
		payCard(A.savings, A.card, '2026-11-20', 10000);
		txn(A.card, '2026-11-25', -30000);
		// A subscription on the card goes into its next payments.
		saveSchedule(db, { ...base, accountId: A.card, nextDate: '2026-12-10', amount: -2000 });
		const pays = forecast(db, TODAY).events.filter((e) => e.estimated);
		expect(pays.map((e) => [e.date, e.accountId, e.amount, e.payee])).toEqual([
			['2026-12-21', A.savings, -32000, 'Card payment'],
			['2027-01-21', A.savings, -2000, 'Card payment'],
			['2027-02-21', A.savings, -2000, 'Card payment']
		]);
	});

	it('pays only your share of a shared card, and nothing estimated if you schedule it', () => {
		db.exec(
			`INSERT INTO partner_balance_entries (person_id, date, kind, amount) VALUES ('sam', '2026-11-01', 'start', 0)`
		);
		txn(A.shared, '2026-11-02', -5000);
		payCard(A.chequing, A.shared, '2026-11-20', 5000);
		txn(A.shared, '2026-11-25', -40000, -20000);
		expect(forecast(db, TODAY).events.find((e) => e.estimated)).toMatchObject({
			date: '2026-12-20',
			amount: -20000
		});
		saveSchedule(db, {
			...base,
			accountId: A.chequing,
			nextDate: '2026-12-18',
			amount: -20000,
			categoryId: null,
			transferAccountId: A.shared
		});
		expect(forecast(db, TODAY).events.filter((e) => e.estimated)).toEqual([]);
	});

	it('names a card it has no payments to learn from', () => {
		txn(A.card, '2026-11-25', -30000);
		expect(forecast(db, TODAY).unknownCards).toEqual(['Card']);
	});

	it('warns when an account would drop below the level, not a wallet that is always below it', () => {
		expect(warnBelow(db)).toBe(DEFAULT_WARN);
		saveSchedule(db, { ...base, accountId: A.savings, nextDate: '2026-12-10', amount: -150000 });
		expect(named('Savings').below).toEqual({ date: '2026-12-10', balance: 50000 });
		expect(named('Savings').nothingIn).toBe(true);
		expect(named('Wallet').below).toBeNull();
		setWarnBelow(db, 0);
		expect(named('Savings').below).toMatchObject({ date: '2027-01-10', balance: -100000 });
	});

	it('includes scheduled ones still to be checked, marked', () => {
		saveSchedule(db, { ...base, accountId: A.chequing, nextDate: '2026-12-10', amount: -5000 });
		db.exec('UPDATE scheduled_transactions SET needs_check = 1');
		expect(forecast(db, TODAY).events[0]).toMatchObject({ amount: -5000, unchecked: true });
	});
});
