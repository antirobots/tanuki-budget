/**
 * The latest balance each bank reported, kept so Tanuki can say whether it still agrees.
 * The comparison is made when asked, so a change since the fetch (an edit, a deleted row)
 * shows straight away.
 */
import type { Cents } from '../money.ts';
import type { DB } from './db/index.ts';

/** Keep the bank's balance for an account, unless one for a later day is already kept. */
export function recordBankBalance(
	db: DB,
	accountId: number,
	asOf: string,
	amount: Cents,
	signUncertain = false
) {
	db.prepare(
		`INSERT INTO bank_balances (account_id, as_of, amount, sign_uncertain) VALUES (?, ?, ?, ?)
		 ON CONFLICT (account_id) DO UPDATE SET
		   as_of = excluded.as_of, amount = excluded.amount, sign_uncertain = excluded.sign_uncertain
		 WHERE excluded.as_of >= bank_balances.as_of`
	).run(accountId, asOf, amount, signUncertain ? 1 : 0);
}

export interface BankCheck {
	/** What the bank said, in Tanuki's sign. */
	bank: Cents;
	/** Tanuki's balance on the same day (for a card, without pending if the bank's is). */
	tanuki: Cents;
	asOf: string;
	ok: boolean;
}

/** Each account's latest bank balance against Tanuki's on that day. */
export function bankChecks(db: DB): Map<number, BankCheck> {
	const rows = db
		.prepare(
			`SELECT b.account_id AS id, b.as_of AS asOf, b.amount, b.sign_uncertain AS unsure,
			        COALESCE((SELECT SUM(t.amount) FROM transactions t
			                  WHERE t.account_id = b.account_id AND t.date <= b.as_of), 0) AS total,
			        CASE WHEN a.kind = 'credit' THEN
			          COALESCE((SELECT SUM(t.amount) FROM transactions t
			                    WHERE t.account_id = b.account_id AND t.date <= b.as_of
			                      AND t.cleared = 'uncleared'), 0)
			        ELSE 0 END AS pending
			 FROM bank_balances b JOIN accounts a ON a.id = b.account_id`
		)
		.all() as {
		id: number;
		asOf: string;
		amount: number;
		unsure: number;
		total: number;
		pending: number;
	}[];
	return new Map(
		rows.map((r) => {
			// Card balances usually leave pending out, but some banks count it: either agrees.
			const posted = r.total - r.pending;
			const fits = (n: number) => n === posted || n === r.total;
			const flipped = r.unsure === 1 && fits(-r.amount);
			const bank = flipped ? -r.amount : r.amount;
			const tanuki = bank === r.total ? r.total : posted;
			return [r.id, { bank, tanuki, asOf: r.asOf, ok: fits(bank) }];
		})
	);
}
