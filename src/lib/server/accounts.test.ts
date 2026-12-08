import { beforeEach, describe, expect, it } from 'vitest';
import { AccountProblem, setAccountClosed, setAccountIcon, setAccountOrder } from './accounts.ts';
import { openDb, type DB } from './db/index.ts';
import { listAccounts } from './queries.ts';

let db: DB;
beforeEach(() => {
	db = openDb(':memory:');
	db.exec(`INSERT INTO accounts (id, name, kind, on_budget) VALUES (1, 'Chequing', 'cash', 1)`);
});
const icon = () => listAccounts(db, '2026-01-01')[0].icon;

describe('account icons', () => {
	it('can be an emoji, a letter badge or a picture, or nothing', () => {
		setAccountIcon(db, 1, { kind: 'emoji', emoji: '🏦' });
		expect(icon()).toEqual({ kind: 'emoji', emoji: '🏦' });
		setAccountIcon(db, 1, { kind: 'badge', letters: 'RBC', color: '#005DAA' });
		expect(icon()).toEqual({ kind: 'badge', letters: 'RBC', color: '#005daa' });
		setAccountIcon(db, 1, { kind: 'image', type: 'image/png', bytes: new Uint8Array([1, 2, 3]) });
		expect(icon()).toEqual({ kind: 'image', src: 'data:image/png;base64,AQID' });
		setAccountIcon(db, 1, null);
		expect(icon()).toBeNull();
	});

	it('refuses what would not work', () => {
		expect(() => setAccountIcon(db, 1, { kind: 'emoji', emoji: 'RBC' })).toThrow(AccountProblem);
		expect(() => setAccountIcon(db, 1, { kind: 'badge', letters: ' ', color: '#000000' })).toThrow(
			AccountProblem
		);
		expect(() =>
			setAccountIcon(db, 1, { kind: 'image', type: 'text/html', bytes: new Uint8Array(1) })
		).toThrow(AccountProblem);
		expect(() =>
			setAccountIcon(db, 1, { kind: 'image', type: 'image/png', bytes: new Uint8Array(400_000) })
		).toThrow(AccountProblem);
	});
});

describe('closing an account', () => {
	const balance = (id: number) =>
		db
			.prepare('SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account_id = ?')
			.pluck()
			.get(id);
	const closed = (id: number) =>
		db.prepare('SELECT closed FROM accounts WHERE id = ?').pluck().get(id);
	beforeEach(() => {
		db.exec(`
			INSERT INTO accounts (id, name, kind, on_budget) VALUES (2, 'Laptop loan', 'loan', 0);
			INSERT INTO transactions (account_id, date, amount, cleared, kind, source) VALUES
			  (2, '2026-01-01', -10000, 'cleared', 'opening', 'manual'),
			  (2, '2026-02-01', 10001, 'cleared', 'adjustment', 'manual'),
			  (1, '2026-01-01', 500, 'cleared', 'opening', 'manual');
		`);
	});

	it("zeroes a paid-off loan's leftover cent, closes it, and reopens it", () => {
		setAccountClosed(db, 2, true, '2026-12-05');
		expect(balance(2)).toBe(0);
		expect(closed(2)).toBe(1);
		setAccountClosed(db, 2, false, '2026-12-05');
		expect(closed(2)).toBe(0);
	});

	it("won't close a budget account that still has money in it", () => {
		expect(() => setAccountClosed(db, 1, true, '2026-12-05')).toThrow(AccountProblem);
		expect(closed(1)).toBe(0);
	});
});

describe('account order', () => {
	it('starts alphabetical and follows the order you drag them into', () => {
		db.exec(`INSERT INTO accounts (id, name, kind, on_budget, sort) VALUES
			(2, 'Savings', 'cash', 1, 2), (3, 'Card', 'credit', 1, 0)`);
		// The sidebar's Cash section, in order.
		const cash = () =>
			listAccounts(db, '2026-01-01')
				.filter((a) => a.kind === 'cash')
				.map((a) => a.name);
		db.exec('UPDATE accounts SET sort = 1 WHERE id = 1');
		expect(cash()).toEqual(['Chequing', 'Savings']);
		setAccountOrder(db, [2, 1]);
		expect(cash()).toEqual(['Savings', 'Chequing']);
		expect(() => setAccountOrder(db, [2, 2])).toThrow(AccountProblem);
	});
});
