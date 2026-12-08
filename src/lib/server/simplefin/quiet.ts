/**
 * Banks that have gone quiet. A bank connection on SimpleFIN Bridge sometimes stops
 * working (the bank wants you to sign in again) without SimpleFIN saying so: the account
 * is still listed, but its balance date stops moving and nothing new arrives. Tanuki can't
 * fix that; it can say so, so the household reconnects the bank on SimpleFIN Bridge.
 */
import type { DB } from '../db/index.ts';

/** A linked account whose latest news is more than this many days old has gone quiet. A
 * weekend is 3 days, so a bank that skips weekends isn't flagged. */
export const QUIET_DAYS = 3;

export interface QuietBank {
	org: string;
	/** The latest day any of these accounts heard from the bank. */
	since: string;
	accounts: { id: number; name: string; since: string }[];
}

/** Linked, open accounts that haven't heard from their bank for over QUIET_DAYS, by bank.
 * Nothing while there's no connection (there's nothing to hear). */
export function quietBanks(db: DB, today: string): QuietBank[] {
	const connected = db.prepare(`SELECT 1 FROM settings WHERE key = 'simplefin_access'`).get();
	if (!connected) return [];
	const rows = db
		.prepare(
			`SELECT s.org, s.balance_date AS since, a.id, a.name
			 FROM simplefin_accounts s JOIN accounts a ON a.id = s.account_id
			 WHERE s.left_out = 0 AND a.closed = 0 AND s.balance_date IS NOT NULL
			   AND s.balance_date < date(?, ?)
			 ORDER BY s.org, a.sort IS NULL, a.sort, a.name`
		)
		.all(today, `-${QUIET_DAYS} days`) as {
		org: string;
		since: string;
		id: number;
		name: string;
	}[];
	const banks = new Map<string, QuietBank>();
	for (const r of rows) {
		const b = banks.get(r.org) ?? { org: r.org, since: r.since, accounts: [] };
		if (r.since > b.since) b.since = r.since;
		b.accounts.push({ id: r.id, name: r.name, since: r.since });
		banks.set(r.org, b);
	}
	return [...banks.values()];
}

/** Each quiet account's latest day of news, by Tanuki account. */
export function quietAccounts(db: DB, today: string): Map<number, string> {
	return new Map(quietBanks(db, today).flatMap((b) => b.accounts.map((a) => [a.id, a.since])));
}
