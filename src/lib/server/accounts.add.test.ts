/** Adding accounts the way a new user does, on a freshly set-up database. */
import { beforeEach, describe, expect, it } from 'vitest';
import { monthBudget } from './budget/budget.ts';
import { AccountProblem, addAccount, CARD_PAYMENT_GROUP, type NewAccountType } from './accounts.ts';
import { openDb, type DB } from './db/index.ts';
import { seedFirstRun } from './firstrun.ts';
import { income } from './insights.ts';
import { listAccounts } from './queries.ts';
import { recordStep, redo, undo } from './undo.ts';

const TODAY = '2026-12-11';
let db: DB;

beforeEach(() => {
	db = openDb(':memory:');
	seedFirstRun(db, 'Sam', TODAY);
});

const add = (name: string, type: NewAccountType, dollars = 0) =>
	addAccount(db, { name, type, balance: Math.round(dollars * 100), today: TODAY });
const rta = () => monthBudget(db, '2026-12', TODAY).readyToAssign;
const balance = (id: number) =>
	db
		.prepare('SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account_id = ?')
		.pluck()
		.get(id);

describe('adding an account', () => {
	it('a checking account: its balance is a starting balance and is Ready to Assign', () => {
		const id = add('Everyday', 'checking', 1000);
		expect(balance(id)).toBe(100000);
		const txn = db.prepare('SELECT * FROM transactions WHERE account_id = ?').get(id) as {
			date: string;
			kind: string;
			payee: string;
		};
		expect([txn.date, txn.kind, txn.payee]).toEqual([TODAY, 'opening', 'Starting Balance']);
		expect(rta()).toBe(100000);
		// A starting balance isn't income.
		expect(income(db, { from: '2026-12', to: '2026-12' })).toEqual([]);
		// It is on the budget side of the sidebar.
		const a = listAccounts(db, TODAY).find((x) => x.id === id)!;
		expect([a.kind, a.onBudget, a.balance]).toEqual(['cash', true, 100000]);
	});

	it('an overdrawn checking account takes from Ready to Assign', () => {
		add('Everyday', 'checking', 1000);
		add('Savings', 'checking', -50);
		expect(rta()).toBe(95000);
	});

	it('a credit card: balance is what is owed, Ready to Assign is unchanged, and it gets a payment category', () => {
		add('Everyday', 'checking', 1000);
		const card = add('Visa', 'card', 500);
		expect(balance(card)).toBe(-50000);
		expect(rta()).toBe(100000);
		const cats = db
			.prepare(
				`SELECT c.name AS name, c.kind AS kind, c.account_id AS account, g.name AS grp
				 FROM categories c JOIN category_groups g ON g.id = c.group_id WHERE c.kind = 'card_payment'`
			)
			.all();
		expect(cats).toEqual([
			{ name: 'Visa', kind: 'card_payment', account: card, grp: CARD_PAYMENT_GROUP }
		]);
		// The group sits right after Ready to Assign's.
		const order = db.prepare('SELECT name FROM category_groups ORDER BY sort').pluck().all();
		expect(order.slice(0, 2)).toEqual(['Inflow', CARD_PAYMENT_GROUP]);
		// The budget can still be worked out.
		expect(() => monthBudget(db, '2026-12', TODAY)).not.toThrow();
	});

	it('a second card shares the Credit Card Payments group', () => {
		add('Visa', 'card', 0);
		add('Mastercard', 'card', 20);
		expect(
			db
				.prepare('SELECT COUNT(*) FROM category_groups WHERE name = ?')
				.pluck()
				.get(CARD_PAYMENT_GROUP)
		).toBe(1);
		expect(
			db.prepare(`SELECT COUNT(*) FROM categories WHERE kind = 'card_payment'`).pluck().get()
		).toBe(2);
	});

	it('a loan has no starting balance here: its page sets that up', () => {
		const id = add('Mortgage', 'loan', 999);
		expect(db.prepare('SELECT COUNT(*) FROM transactions').pluck().get()).toBe(0);
		const a = listAccounts(db, TODAY).find((x) => x.id === id)!;
		expect([a.kind, a.onBudget]).toEqual(['loan', false]);
		expect(rta()).toBe(0);
	});

	it('an investment or other account is tracked only', () => {
		const id = add('Retirement', 'tracked', 25000);
		expect(balance(id)).toBe(2500000);
		expect(rta()).toBe(0);
		const a = listAccounts(db, TODAY).find((x) => x.id === id)!;
		expect([a.kind, a.onBudget]).toEqual(['investment', false]);
		expect(db.prepare('SELECT COUNT(*) FROM transaction_lines').pluck().get()).toBe(0);
	});

	it('a zero balance adds no starting transaction', () => {
		add('Everyday', 'checking', 0);
		expect(db.prepare('SELECT COUNT(*) FROM transactions').pluck().get()).toBe(0);
	});

	it('new accounts go last in the order', () => {
		const a = add('One', 'checking');
		const b = add('Two', 'checking');
		const sorts = db
			.prepare('SELECT sort FROM accounts WHERE id IN (?, ?) ORDER BY id')
			.pluck()
			.all(a, b) as number[];
		expect(sorts[1]).toBeGreaterThan(sorts[0]);
	});

	it('says what is wrong with the name, whatever the case', () => {
		const bad = (name: string) => () => add(name, 'checking');
		expect(bad('   ')).toThrow('Give the account a name');
		expect(bad('x'.repeat(61))).toThrow('shorter');
		add('Joint', 'checking');
		expect(bad('joint')).toThrow(AccountProblem);
		expect(bad('  JOINT ')).toThrow('already have');
		expect(add('Joint   Two', 'checking')).toBeGreaterThan(0);
		expect(db.prepare('SELECT name FROM accounts ORDER BY id').pluck().all()).toEqual([
			'Joint',
			'Joint Two'
		]);
	});

	it('refuses a balance that is not a number, and nothing is left half-made', () => {
		expect(() => addAccount(db, { name: 'Bad', type: 'card', balance: NaN, today: TODAY })).toThrow(
			AccountProblem
		);
		expect(db.prepare('SELECT COUNT(*) FROM accounts').pluck().get()).toBe(0);
		expect(
			db.prepare(`SELECT COUNT(*) FROM categories WHERE kind = 'card_payment'`).pluck().get()
		).toBe(0);
	});

	it('undo takes away the account, its balance and its payment category together, and redo brings them back', () => {
		add('Everyday', 'checking', 1000);
		recordStep(db, 'Add account', () => add('Visa', 'card', 300));
		expect(db.prepare('SELECT COUNT(*) FROM accounts').pluck().get()).toBe(2);
		expect(undo(db)).toBe('Add account Visa');
		expect(db.prepare('SELECT name FROM accounts').pluck().all()).toEqual(['Everyday']);
		expect(db.prepare('SELECT COUNT(*) FROM transactions').pluck().get()).toBe(1);
		expect(
			db.prepare(`SELECT COUNT(*) FROM categories WHERE kind = 'card_payment'`).pluck().get()
		).toBe(0);
		expect(
			db
				.prepare('SELECT COUNT(*) FROM category_groups WHERE name = ?')
				.pluck()
				.get(CARD_PAYMENT_GROUP)
		).toBe(0);
		redo(db);
		expect(db.prepare('SELECT COUNT(*) FROM accounts').pluck().get()).toBe(2);
		expect(
			db.prepare(`SELECT COUNT(*) FROM categories WHERE kind = 'card_payment'`).pluck().get()
		).toBe(1);
		expect(rta()).toBe(100000);
	});
});
