/** The Get started card's steps, on a freshly set-up database. */
import { beforeEach, describe, expect, it } from 'vitest';
import { addAccount } from './accounts.ts';
import { setAssigned } from './budget/budget.ts';
import { openDb, type DB } from './db/index.ts';
import { addTransaction } from './entry.ts';
import { seedFirstRun } from './firstrun.ts';
import { categoriesLookRight, guideState, hideGuide } from './guide.ts';

const TODAY = '2026-12-11';
let db: DB;

beforeEach(() => {
	db = openDb(':memory:');
});

const done = () =>
	Object.fromEntries(guideState(db)!.steps.map((s) => [s.key, s.done])) as Record<string, boolean>;

describe('the Get started card', () => {
	it('is not there on an install that was not set up fresh', () => {
		db.exec(`INSERT INTO accounts (name, kind, on_budget) VALUES ('Chequing', 'cash', 1)`);
		expect(guideState(db)).toBeNull();
		expect(guideState(openDb(':memory:'))).toBeNull();
	});

	it('starts with nothing done and the four steps in order', () => {
		seedFirstRun(db, 'Sam', TODAY);
		const g = guideState(db)!;
		expect(g.visible).toBe(true);
		expect(g.allDone).toBe(false);
		expect(g.steps.map((s) => s.key)).toEqual(['accounts', 'categories', 'assign', 'transactions']);
		expect(done()).toEqual({
			accounts: false,
			categories: false,
			assign: false,
			transactions: false
		});
	});

	it('ticks each step as it is done, and a starting balance is not a transaction', () => {
		seedFirstRun(db, 'Sam', TODAY);
		const account = addAccount(db, {
			name: 'Everyday',
			type: 'checking',
			balance: 100000,
			today: TODAY
		});
		expect(done()).toEqual({
			accounts: true,
			categories: false,
			assign: false,
			transactions: false
		});

		categoriesLookRight(db);
		const groceries = db
			.prepare(`SELECT id FROM categories WHERE name = 'Groceries'`)
			.pluck()
			.get() as number;
		setAssigned(db, '2026-12', groceries, 20000);
		expect(done()).toEqual({ accounts: true, categories: true, assign: true, transactions: false });

		addTransaction(db, {
			accountId: account,
			date: TODAY,
			payee: 'Market',
			amount: -1250,
			categoryId: groceries
		});
		expect(done()).toEqual({ accounts: true, categories: true, assign: true, transactions: true });
		expect(guideState(db)!.allDone).toBe(true);
	});

	it('a closed account alone does not count as added', () => {
		seedFirstRun(db, 'Sam', TODAY);
		const id = addAccount(db, { name: 'Old', type: 'tracked', balance: 0, today: TODAY });
		db.prepare('UPDATE accounts SET closed = 1 WHERE id = ?').run(id);
		expect(done().accounts).toBe(false);
	});

	it('hides, and shows again', () => {
		seedFirstRun(db, 'Sam', TODAY);
		hideGuide(db, true);
		expect(guideState(db)!.visible).toBe(false);
		hideGuide(db, false);
		expect(guideState(db)!.visible).toBe(true);
	});
});
