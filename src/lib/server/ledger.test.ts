import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from './db';
import { partnerBalance } from './ledger';

let db: DB;

function txn(date: string, amount: number, partnerShare: number, kind = 'regular') {
	db.prepare(
		`INSERT INTO transactions (account_id, date, amount, cleared, kind, person_id, partner_share, source)
		 VALUES (1, ?, ?, 'cleared', ?, ?, ?, 'test')`
	).run(date, amount, kind, kind === 'partner_payment' ? 'sam' : null, partnerShare);
}

beforeEach(() => {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (name, kind, on_budget, role, partner_id, partner_share_pct)
		VALUES ('Card', 'credit', 1, 'split', 'sam', 50);
	`);
});

describe('partnerBalance', () => {
	it('is not set until a starting balance is recorded (P2)', () => {
		txn('2026-10-01', -1000, -500);
		expect(partnerBalance(db, 'sam', '2026-12-31')).toBeNull();
	});

	it('moves with shares, payments and adjustments after the start, never before', () => {
		txn('2026-10-01', -1000, -500); // before the start: already included in it
		db.prepare(
			"INSERT INTO partner_balance_entries (person_id, date, kind, amount) VALUES ('sam', '2026-11-15', 'start', 20000)"
		).run();
		txn('2026-11-20', -3000, -1500); // Sam now owes 15.00 more
		txn('2026-11-25', 20000, 0, 'partner_payment'); // Sam pays 200.00
		db.prepare(
			"INSERT INTO partner_balance_entries (person_id, date, kind, amount, note) VALUES ('sam', '2026-11-26', 'adjustment', -500, 'paid in cash')"
		).run();
		expect(partnerBalance(db, 'sam', '2026-11-15')).toBe(20000);
		expect(partnerBalance(db, 'sam', '2026-11-20')).toBe(21500);
		expect(partnerBalance(db, 'sam', '2026-12-31')).toBe(1000);
	});
});
