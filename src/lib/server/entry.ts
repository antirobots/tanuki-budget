/**
 * Entering things by hand on an account page (2026-12-06, as in YNAB):
 *  - a transaction typed in (pending until the bank's download is matched to it);
 *  - reconciling: the bank's balance checked against everything that has cleared, with an
 *    adjustment for any difference, and those transactions locked as reconciled.
 */
import { splitShare, type Cents } from '../money.ts';
import type { DB } from './db/index.ts';

export class EntryProblem extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

interface AccountInfo {
	on_budget: number;
	role: string | null;
	partner_share_pct: number | null;
	closed: number;
	kind: string;
}

function openAccount(db: DB, id: number): AccountInfo {
	const a = db
		.prepare('SELECT on_budget, role, partner_share_pct, closed, kind FROM accounts WHERE id = ?')
		.get(id) as AccountInfo | undefined;
	if (!a || a.closed) throw new EntryProblem('That account is closed.');
	return a;
}

export interface NewTransaction {
	accountId: number;
	date: string;
	payee: string;
	memo?: string;
	/** Negative for money out. */
	amount: Cents;
	categoryId: number | null;
}

/**
 * Add a transaction typed in by hand. It's approved (you entered it), pending until the
 * bank's download is matched to it (importer.ts matches by amount within a few days).
 */
export function addTransaction(db: DB, t: NewTransaction): number {
	const a = openAccount(db, t.accountId);
	if (!DATE.test(t.date)) throw new EntryProblem('Pick a date.');
	if (!t.payee.trim()) throw new EntryProblem('Enter a payee.');
	if (!t.amount) throw new EntryProblem('Enter an amount.');
	if (a.on_budget && t.categoryId === null)
		throw new EntryProblem('Choose a category: it will be in your budget.');
	const partnerShare = a.role ? splitShare(t.amount, a.partner_share_pct ?? 50).partner : 0;
	return db.transaction(() => {
		const id = Number(
			db
				.prepare(
					`INSERT INTO transactions (account_id, date, payee, memo, amount, cleared, kind,
					   partner_share, source, approved)
					 VALUES (?, ?, ?, ?, ?, 'uncleared', 'regular', ?, 'manual', 1)`
				)
				.run(t.accountId, t.date, t.payee.trim(), (t.memo ?? '').trim(), t.amount, partnerShare)
				.lastInsertRowid
		);
		if (a.on_budget)
			db.prepare(
				'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
			).run(id, t.categoryId, t.amount - partnerShare);
		return id;
	})();
}

/** What has cleared (everything but pending): what the bank's balance should be. */
export function clearedBalance(db: DB, accountId: number): Cents {
	return db
		.prepare(
			`SELECT COALESCE(SUM(amount), 0) FROM transactions
			 WHERE account_id = ? AND cleared <> 'uncleared'`
		)
		.pluck()
		.get(accountId) as Cents;
}

/**
 * Reconcile: the bank says the balance (without pending) is `bankBalance`. Any difference
 * is added as a "Reconciliation balance adjustment" dated `today` (on a budget account, to
 * Ready to Assign, as in YNAB); then everything cleared is locked as reconciled.
 * Returns the adjustment (0 if none was needed).
 */
export function reconcile(db: DB, accountId: number, bankBalance: Cents, today: string): Cents {
	const a = openAccount(db, accountId);
	if (a.kind === 'loan')
		throw new EntryProblem("A loan's balance is entered on its own (Lender's balance).");
	return db.transaction(() => {
		const diff = bankBalance - clearedBalance(db, accountId);
		if (diff) {
			const id = Number(
				db
					.prepare(
						`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source, approved)
						 VALUES (?, ?, 'Reconciliation balance adjustment', ?, 'reconciled', 'adjustment', 'manual', 1)`
					)
					.run(accountId, today, diff).lastInsertRowid
			);
			if (a.on_budget) {
				const rta = db
					.prepare(`SELECT id FROM categories WHERE kind = 'ready_to_assign' ORDER BY id LIMIT 1`)
					.pluck()
					.get();
				db.prepare(
					'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
				).run(id, rta, diff);
			}
		}
		db.prepare(
			`UPDATE transactions SET cleared = 'reconciled' WHERE account_id = ? AND cleared = 'cleared'`
		).run(accountId);
		return diff;
	})();
}

/**
 * Payees used before, newest first, with the category last used for each: typing one in
 * picks its category.
 */
export function knownPayees(db: DB): { payee: string; categoryId: number | null }[] {
	return db
		.prepare(
			`SELECT t.payee,
			        COALESCE(
			          (SELECT r.category_id FROM payee_rules r WHERE r.payee = t.payee COLLATE NOCASE),
			          (SELECT l.category_id FROM transaction_lines l WHERE l.transaction_id = t.id
			           ORDER BY l.id LIMIT 1)) AS categoryId
			 FROM transactions t
			 WHERE t.id IN (SELECT MAX(id) FROM transactions
			                WHERE kind = 'regular' AND payee <> '' GROUP BY payee)
			 ORDER BY t.date DESC LIMIT 1000`
		)
		.all() as { payee: string; categoryId: number | null }[];
}
