/** Budget rules (D8), with a made-up household: me, partner Sam. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from '../db/index.ts';
import {
	addMonths,
	monthBudget,
	moveMoney,
	setAssigned,
	startBudget,
	type MonthBudget
} from './budget.ts';

let db: DB;
const ACCT = { chequing: 1, card: 2, shared: 3, loan: 4 };
const CAT = { rta: 1, groceries: 2, fun: 3, cardPay: 4, sharedPay: 5, loan: 6 };

beforeEach(() => {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Card', 'credit', 1, NULL, NULL, NULL),
		  (3, 'Shared card', 'credit', 1, 'split', 'sam', 50),
		  (4, 'Loan', 'loan', 0, NULL, NULL, NULL);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Inflow', 0, 0), (2, 'Cards', 0, 1), (3, 'Everyday', 0, 2);
		INSERT INTO categories (id, group_id, name, kind, account_id, sort) VALUES
		  (1, 1, 'Ready to Assign', 'ready_to_assign', NULL, 0),
		  (2, 3, 'Groceries', 'regular', NULL, 1),
		  (3, 3, 'Fun', 'regular', NULL, 2),
		  (4, 2, 'Card', 'card_payment', 2, 1),
		  (5, 2, 'Shared card', 'card_payment', 3, 2),
		  (6, 3, 'Loan payment', 'regular', NULL, 3);
	`);
});

let nextId = 1;
/** A transaction with one line per [category, amount]; `share` is the partner's part. */
function txn(
	account: number,
	date: string,
	amount: number,
	lines: [number | null, number][] = [[null, amount]],
	extra: { kind?: string; share?: number; peer?: number } = {}
) {
	const id = nextId++;
	db.prepare(
		`INSERT INTO transactions (id, account_id, date, payee, amount, cleared, kind, partner_share,
		   transfer_peer_id, source) VALUES (?, ?, ?, 'x', ?, 'cleared', ?, ?, ?, 'manual')`
	).run(id, account, date, amount, extra.kind ?? 'regular', extra.share ?? 0, extra.peer ?? null);
	for (const [c, a] of lines)
		db.prepare(
			'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
		).run(id, c, a);
	return id;
}

/** A transfer: `amount` leaves `from` and arrives in `to`. Lines only when given. */
function transfer(from: number, to: number, date: string, amount: number, fromLines = false) {
	const a = nextId;
	const b = nextId + 1;
	db.pragma('foreign_keys = OFF');
	txn(from, date, -amount, fromLines ? [[CAT.loan, -amount]] : [], { kind: 'transfer', peer: b });
	txn(to, date, amount, [], { kind: 'transfer', peer: a });
	db.pragma('foreign_keys = ON');
}

const cat = (b: MonthBudget, id: number) =>
	b.groups.flatMap((g) => g.categories).find((c) => c.id === id)!;

describe('starting the budget', () => {
	it('without history, all the cash in budget accounts is Ready to Assign', () => {
		txn(ACCT.chequing, '2026-02-20', 100000, [[CAT.rta, 100000]]);
		txn(ACCT.card, '2026-02-25', -3000, [[CAT.fun, -3000]]);
		startBudget(db, '2026-03');
		const b = monthBudget(db, '2026-03');
		// The card debt from before isn't taken from Ready to Assign: its payment category
		// shows it isn't covered yet.
		expect(b.readyToAssign).toBe(100000);
		expect(cat(b, CAT.fun).available).toBe(0);
		expect(cat(b, CAT.cardPay)).toMatchObject({ available: 0, cardBalance: -3000 });
		expect(() => startBudget(db, '2026-04')).toThrow();
	});

	it('opens each category with what it carried in from the imported plan', () => {
		txn(ACCT.chequing, '2026-02-20', 100000, [[CAT.rta, 100000]]);
		db.exec(`INSERT INTO ynab_plan_history VALUES
			('2026-03', 2, 20000, -5000, 25000),   -- Groceries carried in 10,000
			('2026-03', 3, 0, 0, -1000),           -- Fun carried in -1,000
			('2026-04', 2, 15000, 0, 40000)`);
		// March's transactions as they were in the history.
		txn(ACCT.chequing, '2026-03-05', -5000, [[CAT.groceries, -5000]]);
		startBudget(db, '2026-03');
		const march = monthBudget(db, '2026-03');
		expect(cat(march, CAT.groceries)).toMatchObject({
			assigned: 20000,
			activity: -5000,
			available: 25000
		});
		expect(cat(march, CAT.fun).available).toBe(-1000);
		// 100,000 in the bank before March; 9,000 of it was in categories.
		// Assigned: 20,000 in March, 15,000 in April.
		expect(march.readyToAssign).toBe(100000 - 9000 - 35000);
		expect(cat(monthBudget(db, '2026-04'), CAT.groceries).assigned).toBe(15000);
	});
});

describe('a month in the budget', () => {
	beforeEach(() => {
		txn(ACCT.chequing, '2026-02-01', 100000, [[CAT.rta, 100000]]);
		startBudget(db, '2026-03');
	});

	it('assigning takes money from Ready to Assign', () => {
		setAssigned(db, '2026-03', CAT.groceries, 40000);
		const b = monthBudget(db, '2026-03');
		expect(b.readyToAssign).toBe(60000);
		expect(cat(b, CAT.groceries)).toMatchObject({ assigned: 40000, available: 40000 });
		setAssigned(db, '2026-03', CAT.groceries, 0);
		expect(monthBudget(db, '2026-03').readyToAssign).toBe(100000);
	});

	it('assigning ahead uses the money now', () => {
		setAssigned(db, '2026-05', CAT.fun, 10000);
		expect(monthBudget(db, '2026-03').readyToAssign).toBe(90000);
		expect(cat(monthBudget(db, '2026-04'), CAT.fun).available).toBe(0);
		expect(cat(monthBudget(db, '2026-05'), CAT.fun).available).toBe(10000);
	});

	it('income adds to Ready to Assign in the month it arrives', () => {
		txn(ACCT.chequing, '2026-04-15', 50000, [[CAT.rta, 50000]]);
		expect(monthBudget(db, '2026-03').readyToAssign).toBe(100000);
		expect(monthBudget(db, '2026-04').readyToAssign).toBe(150000);
	});

	it('balances roll over, and overspending carries forward until covered', () => {
		setAssigned(db, '2026-03', CAT.groceries, 30000);
		txn(ACCT.chequing, '2026-03-10', -45000, [[CAT.groceries, -45000]]);
		expect(cat(monthBudget(db, '2026-03'), CAT.groceries).available).toBe(-15000);
		expect(cat(monthBudget(db, '2026-04'), CAT.groceries)).toMatchObject({
			assigned: 0,
			activity: 0,
			available: -15000
		});
		moveMoney(db, '2026-04', CAT.rta, CAT.groceries, 15000);
		expect(cat(monthBudget(db, '2026-04'), CAT.groceries).available).toBe(0);
		expect(monthBudget(db, '2026-04').readyToAssign).toBe(100000 - 30000 - 15000);
	});

	it('moves money between categories', () => {
		setAssigned(db, '2026-03', CAT.groceries, 30000);
		moveMoney(db, '2026-03', CAT.groceries, CAT.fun, 5000);
		const b = monthBudget(db, '2026-03');
		expect(cat(b, CAT.groceries).assigned).toBe(25000);
		expect(cat(b, CAT.fun).assigned).toBe(5000);
		expect(b.readyToAssign).toBe(70000);
		moveMoney(db, '2026-03', CAT.fun, CAT.rta, 5000);
		expect(monthBudget(db, '2026-03').readyToAssign).toBe(75000);
	});

	it('spending on a card moves the money to its payment category; paying it takes it out', () => {
		setAssigned(db, '2026-03', CAT.groceries, 30000);
		txn(ACCT.card, '2026-03-04', -12000, [[CAT.groceries, -12000]]);
		txn(ACCT.card, '2026-03-06', 2000, [[CAT.groceries, 2000]]); // a refund
		let b = monthBudget(db, '2026-03');
		expect(cat(b, CAT.groceries).available).toBe(20000);
		expect(cat(b, CAT.cardPay)).toMatchObject({
			activity: 10000,
			available: 10000,
			cardBalance: -10000
		});
		transfer(ACCT.chequing, ACCT.card, '2026-03-20', 10000);
		b = monthBudget(db, '2026-03');
		expect(cat(b, CAT.cardPay)).toMatchObject({ activity: 0, available: 0, cardBalance: 0 });
		expect(b.readyToAssign).toBe(70000);
	});

	it('on a split card only your share moves', () => {
		txn(ACCT.shared, '2026-03-04', -8001, [[CAT.groceries, -4001]], { share: -4000 });
		// The partner pays their half straight onto the card: not yours, so no change.
		txn(ACCT.shared, '2026-03-10', 4000, [], { kind: 'partner_payment' });
		const b = monthBudget(db, '2026-03');
		expect(cat(b, CAT.groceries).activity).toBe(-4001);
		expect(cat(b, CAT.sharedPay)).toMatchObject({ available: 4001, cardBalance: -4001 });
		expect(b.readyToAssign).toBe(100000);
	});

	it('a payment to a tracking account (a loan) is spending in its category', () => {
		transfer(ACCT.chequing, ACCT.loan, '2026-03-15', 25000, true);
		expect(cat(monthBudget(db, '2026-03'), CAT.loan).activity).toBe(-25000);
	});

	it('counts spending still without a category', () => {
		txn(ACCT.card, '2026-03-04', -1500);
		expect(monthBudget(db, '2026-03').uncategorised).toEqual({ count: 1, amount: -1500 });
	});

	it("can't assign before the start, or to Ready to Assign itself", () => {
		expect(() => setAssigned(db, '2026-02', CAT.fun, 100)).toThrow();
		expect(() => setAssigned(db, '2026-03', CAT.rta, 100)).toThrow();
	});
});

it('counts months across years', () => {
	expect(addMonths('2026-11', 2)).toBe('2027-01');
	expect(addMonths('2027-01', -1)).toBe('2026-12');
});
