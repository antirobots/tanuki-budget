/** Tags, with a made-up household: chequing, a card shared half with Sam, a shop account. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from './db/index.ts';
import { recordStep, undo, undoState } from './undo.ts';
import { transactionRows } from './inbox/queries.ts';
import { RuleProblem, saveRule } from './inbox/rules.ts';
import {
	addTag,
	deleteTag,
	listTags,
	mergeTag,
	removeTag,
	renameTag,
	TagProblem,
	tagNamed,
	taggedTransactions,
	tagsOf,
	tagTotals
} from './tags.ts';

let db: DB;

function txn(account: number, date: string, amount: number, kind = 'regular', share = 0) {
	return Number(
		db
			.prepare(
				`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source, partner_share)
				 VALUES (?, ?, 'Shop', ?, 'cleared', ?, 'manual', ?)`
			)
			.run(account, date, amount, kind, share).lastInsertRowid
	);
}

let a: number, b: number, c: number;
beforeEach(() => {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Card', 'credit', 1, 'split', 'sam', 50),
		  (3, 'Shop', 'cash', 0, NULL, NULL, NULL);
	`);
	a = txn(1, '2026-10-01', -5000);
	b = txn(1, '2026-10-05', -2000);
	c = txn(1, '2026-10-09', -1000);
});

describe('tagging', () => {
	it('adds a tag by name, reusing one in another case', () => {
		expect(addTag(db, [a, b], ' Trip ')).toBe(2);
		expect(addTag(db, [b, c], 'trip')).toBe(1);
		expect(listTags(db)).toEqual([{ id: 1, name: 'Trip' }]);
		expect(tagsOf(db, [a, b, c]).get(c)).toEqual([{ id: 1, name: 'Trip' }]);
	});

	it('refuses a blank or very long name', () => {
		expect(() => tagNamed(db, '  ')).toThrow(TagProblem);
		expect(() => tagNamed(db, 'x'.repeat(41))).toThrow(TagProblem);
	});

	it('lists each transaction’s tags by name, and nothing for untagged ones', () => {
		addTag(db, [a], 'Zoo');
		addTag(db, [a], 'Art');
		const m = tagsOf(db, [a, b]);
		expect(m.get(a)!.map((t) => t.name)).toEqual(['Art', 'Zoo']);
		expect(m.get(b)).toBeUndefined();
		expect(tagsOf(db, []).size).toBe(0);
	});

	it('removes a tag from some transactions', () => {
		addTag(db, [a, b], 'Trip');
		expect(removeTag(db, [a], 1)).toBe(1);
		expect([...tagsOf(db, [a, b]).keys()]).toEqual([b]);
	});

	it('drops the link when a transaction goes', () => {
		addTag(db, [a], 'Trip');
		db.prepare('DELETE FROM transactions WHERE id = ?').run(a);
		expect(db.prepare('SELECT COUNT(*) FROM transaction_tags').pluck().get()).toBe(0);
	});
});

describe('managing tags', () => {
	it('renames, but not onto another tag’s name', () => {
		addTag(db, [a], 'Trip');
		addTag(db, [b], 'Reno');
		renameTag(db, 1, 'Paris trip');
		expect(listTags(db).map((t) => t.name)).toEqual(['Paris trip', 'Reno']);
		expect(() => renameTag(db, 1, 'reno')).toThrow(TagProblem);
		renameTag(db, 2, 'RENO'); // its own name in another case is fine
	});

	it('merges one tag into another, even where both are on a transaction', () => {
		addTag(db, [a, b], 'Trip');
		addTag(db, [b, c], 'Travel');
		mergeTag(db, 2, 1);
		expect(listTags(db)).toEqual([{ id: 1, name: 'Trip' }]);
		expect(
			db.prepare('SELECT transaction_id FROM transaction_tags ORDER BY 1').pluck().all()
		).toEqual([a, b, c]);
	});

	it('deletes a tag, keeping its transactions', () => {
		addTag(db, [a], 'Trip');
		deleteTag(db, 1);
		expect(listTags(db)).toEqual([]);
		expect(db.prepare('SELECT COUNT(*) FROM transactions').pluck().get()).toBe(3);
	});
});

describe('totals', () => {
	beforeEach(() => {
		const refund = txn(1, '2026-10-20', 1500);
		const transfer = txn(1, '2026-10-21', -9000, 'transfer');
		const sale = txn(3, '2026-11-02', 4000); // a sale in a tracking account
		const shared = txn(2, '2026-11-03', -6000, 'regular', -3000); // half is Sam's
		addTag(db, [a, b, refund, transfer, shared], 'Trip');
		addTag(db, [sale, c], 'Shop');
	});

	it('gives money in, out and net at your part, leaving transfers out', () => {
		expect(tagTotals(db)).toEqual([
			{
				id: 1,
				name: 'Trip',
				in: 1500,
				out: 10000,
				net: -8500,
				count: 4,
				first: '2026-10-01',
				last: '2026-11-03'
			},
			{
				id: 2,
				name: 'Shop',
				in: 4000,
				out: 1000,
				net: 3000,
				count: 2,
				first: '2026-10-09',
				last: '2026-11-02'
			}
		]);
	});

	it('can total a range of dates', () => {
		expect(tagTotals(db, { from: '2026-11-01', to: '2026-12-01' })).toEqual([
			{
				id: 2,
				name: 'Shop',
				in: 4000,
				out: 0,
				net: 4000,
				count: 1,
				first: '2026-11-02',
				last: '2026-11-02'
			},
			{
				id: 1,
				name: 'Trip',
				in: 0,
				out: 3000,
				net: -3000,
				count: 1,
				first: '2026-11-03',
				last: '2026-11-03'
			}
		]);
	});

	it('lists a tag’s transactions, newest first, at your part', () => {
		const rows = taggedTransactions(db, 1);
		expect(rows.map((r) => [r.date, r.amount])).toEqual([
			['2026-11-03', -3000],
			['2026-10-21', -9000],
			['2026-10-20', 1500],
			['2026-10-05', -2000],
			['2026-10-01', -5000]
		]);
		expect(rows[0]).toMatchObject({ payee: 'Shop', accountName: 'Card' });
	});
});

it('undoes tagging and deleting a tag', () => {
	recordStep(db, 'Tag', () => addTag(db, [a, b], 'Trip'));
	recordStep(db, 'Delete tag', () => deleteTag(db, 1));
	undo(db);
	expect(tagsOf(db, [a, b]).get(b)).toEqual([{ id: 1, name: 'Trip' }]);
	undo(db);
	expect(listTags(db)).toEqual([]);
	expect(db.prepare('SELECT COUNT(*) FROM transaction_tags').pluck().get()).toBe(0);
});

it('shows each row’s tags in transaction lists', () => {
	addTag(db, [a], 'Trip');
	const rows = transactionRows(db, { where: '1', params: [] });
	expect(rows.find((r) => r.id === a)!.tags).toEqual([{ id: 1, name: 'Trip' }]);
	expect(rows.find((r) => r.id === b)!.tags).toEqual([]);
});

it('names tagging steps for the Undo button', () => {
	recordStep(db, 'Tag', () => addTag(db, [a], 'Trip'));
	expect(undoState(db).undo).toBe('Tag Shop -$50.00 #Trip');
	recordStep(db, 'Tag transactions', () => addTag(db, [b, c], 'Trip'));
	expect(undoState(db).undo).toBe('Tag transactions (2 transactions) #Trip');
	recordStep(db, 'Rename tag', () => renameTag(db, 1, 'Paris'));
	expect(undoState(db).undo).toBe('Rename tag #Paris');
	recordStep(db, 'Delete tag', () => deleteTag(db, 1));
	expect(undoState(db).undo).toBe('Delete tag #Paris');
});

it('names a payee rule step after the payee, even when it makes a tag', () => {
	recordStep(db, 'Save payee rule', () =>
		saveRule(db, { payee: 'Etsy', categoryId: null, tags: ['Side business'] })
	);
	expect(undoState(db).undo).toBe('Save payee rule Etsy');
});

it('names a step by its transaction when tags only change along with it', () => {
	addTag(db, [a], 'Trip');
	recordStep(db, 'Delete', () => db.prepare('DELETE FROM transactions WHERE id = ?').run(a));
	expect(undoState(db).undo).toBe('Delete Shop -$50.00');
});

it('turns a bad tag on a payee rule into a message', () => {
	expect(() => saveRule(db, { payee: 'X', categoryId: null, tags: ['#'] })).toThrow(RuleProblem);
	expect(() => saveRule(db, { payee: 'X', categoryId: null, tags: ['x'.repeat(41)] })).toThrow(
		RuleProblem
	);
});
