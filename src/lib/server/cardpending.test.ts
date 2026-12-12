import { describe, expect, it } from 'vitest';
import { addAccount } from './accounts.ts';
import { bankChecks, recordBankBalance } from './bankbalance.ts';
import { openDb } from './db/index.ts';
import { addTransaction } from './entry.ts';
import { editTransaction } from './inbox/actions.ts';
import { listAccounts } from './queries.ts';

/** A card owing $100.00, with a $10.00 charge still pending. */
function card() {
	const db = openDb(':memory:');
	const id = addAccount(db, { name: 'Visa', type: 'card', balance: 10000, today: '2026-03-01' });
	const txn = addTransaction(db, {
		accountId: id,
		date: '2026-03-02',
		payee: 'Cafe',
		amount: -1000,
		categoryId: db.prepare('SELECT id FROM categories LIMIT 1').pluck().get() as number
	});
	return { db, id, txn };
}

describe('what is pending on a card', () => {
	it('is told apart from the balance', () => {
		const { db } = card();
		const [a] = listAccounts(db, '2026-03-02');
		expect([a.balance, a.pending]).toEqual([-11000, -1000]);
	});

	it('does not count against the bank, whether or not the bank counts it', () => {
		const { db, id } = card();
		for (const bank of [-10000, -11000]) {
			recordBankBalance(db, id, '2026-03-02', bank);
			expect(bankChecks(db).get(id)).toMatchObject({ tanuki: bank, ok: true });
		}
		recordBankBalance(db, id, '2026-03-02', -9000);
		expect(bankChecks(db).get(id)).toMatchObject({ tanuki: -10000, ok: false });
	});
});

describe('a memo', () => {
	it('can be added and cleared, and is left alone when not sent', () => {
		const { db, txn } = card();
		const memo = () => db.prepare('SELECT memo FROM transactions WHERE id = ?').pluck().get(txn);
		editTransaction(db, txn, { memo: '  with Sam ' });
		expect(memo()).toBe('with Sam');
		editTransaction(db, txn, { payee: 'Coffee' });
		expect(memo()).toBe('with Sam');
		editTransaction(db, txn, { memo: '' });
		expect(memo()).toBe('');
	});
});
