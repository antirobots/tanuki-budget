/** The health check, with a made-up household: me, partner Sam, chequing, a card, a shared card. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from '../db/index.ts';
import { monthBudget, setAssigned, startBudget } from './budget.ts';
import { dismissIssue, fixIssue, healthCheck, HealthProblem } from './health.ts';

let db: DB;
let nextId = 1;
const TODAY = '2026-11-20';

function txn(account: number, date: string, amount: number, lines: [number, number][], share = 0) {
	const id = nextId++;
	db.prepare(
		`INSERT INTO transactions (id, account_id, date, payee, amount, cleared, kind, partner_share, source)
		 VALUES (?, ?, ?, 'Shop', ?, 'cleared', 'regular', ?, 'manual')`
	).run(id, account, date, amount, share);
	for (const [c, a] of lines)
		db.prepare(
			'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
		).run(id, c, a);
}

const rta = () => monthBudget(db, '2026-11', TODAY).readyToAssign;

beforeEach(() => {
	nextId = 1;
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Card', 'credit', 1, NULL, NULL, NULL),
		  (3, 'Shared card', 'credit', 1, 'split', 'sam', 50);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Inflow', 0, 0), (2, 'Cards', 0, 1), (3, 'Everyday', 0, 2);
		INSERT INTO categories (id, group_id, name, kind, account_id, sort) VALUES
		  (1, 1, 'Ready to Assign', 'ready_to_assign', NULL, 0),
		  (2, 3, 'Groceries', 'regular', NULL, 1),
		  (3, 3, 'Fun', 'regular', NULL, 2),
		  (4, 2, 'Card', 'card_payment', 2, 1),
		  (5, 2, 'Shared card', 'card_payment', 3, 2);
		INSERT INTO partner_balance_entries (person_id, date, kind, amount) VALUES ('sam', '2026-11-01', 'start', 0);
	`);
	startBudget(db, '2026-11');
	txn(1, '2026-11-01', 100000, [[1, 100000]]);
	setAssigned(db, '2026-11', 2, 30000);
	txn(2, '2026-11-05', -10000, [[2, -10000]]);
	// $40 on the shared card: my half is $20, Sam owes the other $20.
	txn(3, '2026-11-06', -4000, [[3, -2000]], -2000);
});

describe('health check', () => {
	it('says nothing when everything adds up', () => {
		expect(healthCheck(db, TODAY)).toEqual([]);
	});

	it('spots a card payment category holding too much, and moves the extra back', () => {
		setAssigned(db, '2026-11', 5, 5000);
		const [issue] = healthCheck(db, TODAY);
		expect(issue.title).toBe('Shared card holds $50.00 more than your share of what the card owes');
		expect(issue.detail).toContain('Sam owes $20.00 of that, so your share is $20.00');
		expect(issue.fix?.label).toBe('Move $50.00 to Ready to Assign');
		const before = rta();
		fixIssue(db, issue.key, TODAY);
		expect(rta()).toBe(before + 5000);
		expect(healthCheck(db, TODAY)).toEqual([]);
		// The page was stale: nothing to fix any more.
		expect(() => fixIssue(db, issue.key, TODAY)).toThrow(HealthProblem);
	});

	it('spots one holding too little, and covers it from Ready to Assign', () => {
		setAssigned(db, '2026-11', 4, -3000);
		const [issue] = healthCheck(db, TODAY);
		expect(issue.title).toBe('Card holds $30.00 less than what the card owes');
		expect(issue.fix?.label).toBe('Cover $30.00 from Ready to Assign');
		fixIssue(db, issue.key, TODAY);
		expect(healthCheck(db, TODAY)).toEqual([]);
	});

	it('ignores odd cents', () => {
		setAssigned(db, '2026-11', 5, 1);
		expect(healthCheck(db, TODAY)).toEqual([]);
	});

	it('leaves a dismissed issue hidden until its amount changes', () => {
		setAssigned(db, '2026-11', 5, 5000);
		dismissIssue(db, healthCheck(db, TODAY)[0].key, TODAY);
		expect(healthCheck(db, TODAY)).toEqual([]);
		setAssigned(db, '2026-11', 5, 6000);
		expect(healthCheck(db, TODAY)[0].title).toContain('$60.00 more');
	});

	it('skips a shared card until the partner’s balance has started', () => {
		db.exec(`DELETE FROM partner_balance_entries`);
		setAssigned(db, '2026-11', 5, 5000);
		expect(healthCheck(db, TODAY)).toEqual([]);
	});

	it('points out transactions dated after today', () => {
		txn(1, '2026-11-25', -1000, [[2, -1000]]);
		const [issue] = healthCheck(db, TODAY);
		expect(issue.title).toBe('A transaction is dated in the future (2026-11-25)');
		expect(issue.link).toEqual({ href: '/accounts/1', text: 'Open the account' });
		expect(issue.fix).toBeNull();
	});

	it('notices when the budget and the money in your accounts disagree', () => {
		// Money that reached chequing without the budget knowing (no Ready to Assign line).
		db.prepare(
			`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source)
			 VALUES (1, '2026-11-10', 'Odd', 2500, 'cleared', 'regular', 'manual')`
		).run();
		const titles = healthCheck(db, TODAY).map((i) => i.title);
		expect(titles).toContain('The budget is $25.00 short of the money in your accounts');
	});
});
