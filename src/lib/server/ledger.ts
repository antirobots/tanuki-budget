/** Read-side questions about money. Each is a single, auditable query. */
import type { Cents } from '../money';
import type { DB } from './db';

export function accountBalance(db: DB, accountName: string, asOf: string): Cents {
	return db
		.prepare(
			`SELECT COALESCE(SUM(t.amount), 0) FROM transactions t
			 JOIN accounts a ON a.id = t.account_id
			 WHERE a.name = ? AND t.date <= ?`
		)
		.pluck()
		.get(accountName, asOf) as number;
}

/**
 * What a partner owes you (positive), or null if no starting balance has been set (P2).
 * Latest 'start' entry + their share of split-account transactions after it − their payments
 * after it + any 'adjustment' entries after it.
 */
export function partnerBalance(db: DB, personId: string, asOf: string): Cents | null {
	const start = db
		.prepare(
			`SELECT date, amount FROM partner_balance_entries
			 WHERE person_id = ? AND kind = 'start' AND date <= ?
			 ORDER BY date DESC, id DESC LIMIT 1`
		)
		.get(personId, asOf) as { date: string; amount: number } | undefined;
	if (!start) return null;
	const after = [personId, start.date, asOf];
	const sum = (sql: string) =>
		db
			.prepare(sql)
			.pluck()
			.get(...after) as number;
	const adjustments = sum(
		`SELECT COALESCE(SUM(amount), 0) FROM partner_balance_entries
		 WHERE person_id = ? AND kind = 'adjustment' AND date > ? AND date <= ?`
	);
	const shares = sum(
		`SELECT COALESCE(SUM(t.partner_share), 0) FROM transactions t
		 JOIN accounts a ON a.id = t.account_id
		 WHERE a.role = 'split' AND a.partner_id = ? AND t.date > ? AND t.date <= ?`
	);
	const payments = sum(
		`SELECT COALESCE(SUM(amount), 0) FROM transactions
		 WHERE kind = 'partner_payment' AND person_id = ? AND date > ? AND date <= ?`
	);
	// A charge has a negative share (money out); the partner owes the opposite of that.
	return start.amount + adjustments - shares - payments;
}
