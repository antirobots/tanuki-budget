/** Undo and redo, with a made-up household: me and a chequing account. */
import { beforeEach, describe, expect, it } from 'vitest';
import { monthBudget, moveMoney, setAssigned, startBudget } from './budget/budget.ts';
import { openDb, type DB } from './db/index.ts';
import { approve, setLines } from './inbox/actions.ts';
import {
	actionLabel,
	KEEP_STEPS,
	NothingToUndo,
	recordStep,
	redo,
	undo,
	undoState
} from './undo.ts';

let db: DB;

beforeEach(() => {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1);
		INSERT INTO accounts (id, name, kind, on_budget) VALUES (1, 'Chequing', 'cash', 1);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Inflow', 0, 0), (2, 'Everyday', 0, 1);
		INSERT INTO categories (id, group_id, name, kind, sort) VALUES
		  (1, 1, 'Ready to Assign', 'ready_to_assign', 0), (2, 2, 'Groceries', 'regular', 0), (3, 2, 'Fun', 'regular', 1);
		INSERT INTO transactions (id, account_id, date, payee, amount, cleared, kind, source, approved)
		  VALUES (1, 1, '2026-10-01', 'Pay', 100000, 'cleared', 'regular', 'manual', 1),
		         (2, 1, '2026-11-03', 'Costco', -4500, 'cleared', 'regular', 'file', 0);
		INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (1, 1, 100000), (2, NULL, -4500);
	`);
	startBudget(db, '2026-11');
});

const txn = () =>
	db.prepare('SELECT approved, payee FROM transactions WHERE id = 2').get() as {
		approved: number;
		payee: string;
	};
const lines = () =>
	db
		.prepare(
			'SELECT category_id, amount FROM transaction_lines WHERE transaction_id = 2 ORDER BY id'
		)
		.all();

describe('undo and redo', () => {
	it('puts back an approval with its category, and redoes it', () => {
		recordStep(db, 'Approve', () => approve(db, 2, { categoryId: 2, payee: 'Costco Wholesale' }));
		expect(undoState(db)).toMatchObject({ undo: 'Approve Costco Wholesale -$45.00', redo: null });

		expect(undo(db)).toBe('Approve Costco Wholesale -$45.00');
		expect(txn()).toEqual({ approved: 0, payee: 'Costco' });
		expect(lines()).toEqual([{ category_id: null, amount: -4500 }]);
		expect(undoState(db)).toMatchObject({ undo: null, redo: 'Approve Costco Wholesale -$45.00' });

		redo(db);
		expect(txn()).toEqual({ approved: 1, payee: 'Costco Wholesale' });
		expect(lines()).toEqual([{ category_id: 2, amount: -4500 }]);
	});

	it('restores deleted rows with the same ids (a split put back to one line)', () => {
		recordStep(db, 'Split', () =>
			setLines(db, 2, [
				{ categoryId: 2, amount: -3000 },
				{ categoryId: 3, amount: -1500 }
			])
		);
		recordStep(db, 'Split', () => setLines(db, 2, [{ categoryId: 3, amount: -4500 }]));
		undo(db);
		expect(lines()).toEqual([
			{ category_id: 2, amount: -3000 },
			{ category_id: 3, amount: -1500 }
		]);
		undo(db);
		expect(lines()).toEqual([{ category_id: null, amount: -4500 }]);
		redo(db);
		redo(db);
		expect(lines()).toEqual([{ category_id: 3, amount: -4500 }]);
	});

	it('undoes budget changes, newest first', () => {
		recordStep(db, 'Assign', () => setAssigned(db, '2026-11', 2, 40000));
		recordStep(db, 'Move money:', () => moveMoney(db, '2026-11', 2, 3, 10000));
		const rta = () => monthBudget(db, '2026-11').readyToAssign;
		expect(rta()).toBe(60000);
		expect(undoState(db).undo).toBe('Move money: (2 categories)');
		undo(db);
		undo(db);
		expect(rta()).toBe(100000);
		expect(db.prepare('SELECT COUNT(*) FROM budget_assignments').pluck().get()).toBe(0);
	});

	it('a new change after an undo drops what could have been redone', () => {
		recordStep(db, 'Assign', () => setAssigned(db, '2026-11', 2, 40000));
		const first = undoState(db).lastId!;
		undo(db);
		// Undoing isn't a new change: the page shows no "new change" message for it.
		expect(undoState(db).lastId).toBe(first);
		recordStep(db, 'Assign', () => setAssigned(db, '2026-11', 3, 5000));
		expect(undoState(db)).toMatchObject({ undo: 'Assign Fun', redo: null });
		expect(undoState(db).lastId).toBeGreaterThan(first);
		expect(() => redo(db)).toThrow(NothingToUndo);
	});

	it("doesn't keep a step that changed nothing, and keeps only the latest steps", () => {
		recordStep(db, 'Nothing', () => {});
		expect(undoState(db).undo).toBeNull();
		for (let i = 1; i <= KEEP_STEPS + 5; i++)
			recordStep(db, 'Assign', () => setAssigned(db, '2026-11', 2, i * 100));
		expect(db.prepare('SELECT COUNT(*) FROM undo_steps').pluck().get()).toBe(KEEP_STEPS);
	});

	it('changes made outside a step (imports from code, migrations) are not recorded', () => {
		setAssigned(db, '2026-11', 2, 40000);
		expect(() => undo(db)).toThrow(NothingToUndo);
	});

	it('works on tables keyed by text, like learned payee names', () => {
		recordStep(db, 'Approve', () => approve(db, 2, { categoryId: 2, payee: 'Costco Wholesale' }));
		db.prepare(`UPDATE transactions SET bank_payee = 'COSTCO #123' WHERE id = 2`).run();
		recordStep(db, 'Learn', () =>
			db.prepare(`INSERT INTO payee_aliases (key, payee) VALUES ('costco', 'Costco')`).run()
		);
		undo(db);
		expect(db.prepare('SELECT COUNT(*) FROM payee_aliases').pluck().get()).toBe(0);
		redo(db);
		expect(db.prepare('SELECT payee FROM payee_aliases').pluck().get()).toBe('Costco');
	});

	it('names page actions for the button', () => {
		expect(actionLabel('/', 'approve')).toBe('Approve');
		expect(actionLabel('/accounts/new', 'add')).toBe('Add account');
		expect(actionLabel('/budget', 'assign')).toBe('Assign');
		expect(actionLabel('/', 'assign')).toBe('Import into an account');
		expect(actionLabel('/x', 'somethingNew')).toBe('Something New');
	});
});

it('does not make undo steps of notes being seen', () => {
	recordStep(db, 'Seen', () => {
		db.prepare(`INSERT INTO review_seen (month, seen_at) VALUES ('2026-11', 'now')`).run();
		db.prepare(`INSERT INTO subscription_seen (note, seen_at) VALUES ('x', 'now')`).run();
	});
	expect(undoState(db).undo).toBeNull();
});
