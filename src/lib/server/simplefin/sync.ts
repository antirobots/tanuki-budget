/**
 * A household's SimpleFIN connection (DESIGN.md "SimpleFIN sync"). Everything is kept in
 * the household's own database (D1): the access link (encrypted), which SimpleFIN account
 * is which Tanuki account, and how the last fetch went.
 *
 * A fetch is two halves: `fetchFromBank` talks to SimpleFIN (slow, may fail, changes
 * nothing), then `applyFetch` brings the result in, all in one database transaction:
 * - a linked budget account's rows go through the importer, like a downloaded file;
 * - a linked tracking account takes the balance: a loan's as the lender's balance, any
 *   other's (an investment) as its value for Net worth.
 */
import { randomUUID } from 'node:crypto';
import type { DB } from '../db/index.ts';
import { decrypt, encrypt, SecretProblem } from '../secrets.ts';
import { recordBankBalance } from '../bankbalance.ts';
import { recordingStep, recordStep } from '../undo.ts';
import { finishBatch, importFetched } from '../inbox/importer.ts';
import { setLenderBalance } from '../loan.ts';
import { updateBalance } from '../networth.ts';
import { quietBanks, type QuietBank } from './quiet.ts';
import {
	cents,
	claimToken,
	dayOf,
	fetchAccounts,
	SimplefinProblem,
	toBankFile,
	type SfResult
} from './client.ts';

/** Each fetch looks this far back, to catch rows a bank posts late. */
export const SYNC_DAYS = 14;
/** SimpleFIN gives at most 90 days; a first fetch never asks for more. */
const MAX_DAYS = 90;
/** A loan payment this recent may not have reached the bank's balance yet. */
const LOAN_POSTING_DAYS = 3;

const KEY = {
	access: 'simplefin_access',
	fetchedAt: 'simplefin_fetched_at',
	problem: 'simplefin_problem',
	messages: 'simplefin_messages'
};

function getSetting(db: DB, key: string): string | null {
	return (
		(db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(key) as string) ?? null
	);
}
function setSetting(db: DB, key: string, value: string | null) {
	if (value === null) db.prepare('DELETE FROM settings WHERE key = ?').run(key);
	else
		db.prepare(
			'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
		).run(key, value);
}

export { SimplefinProblem };
export { quietBanks, QUIET_DAYS, type QuietBank } from './quiet.ts';

/** Connect with a setup token from SimpleFIN Bridge (it can only be used once). */
export async function connect(db: DB, token: string, fetchFn: typeof fetch = fetch) {
	if (!token.trim()) throw new SimplefinProblem('Paste the setup token from SimpleFIN Bridge.');
	saveAccess(db, await claimToken(token, fetchFn));
}

/** Keep an access link (already claimed) for this household, encrypted. */
export function saveAccess(db: DB, access: string) {
	db.transaction(() => {
		setSetting(db, KEY.access, encrypt(access));
		setSetting(db, KEY.problem, null);
	})();
}

/** Forget the connection. Account links are kept, so connecting again picks them up. */
export function disconnect(db: DB) {
	db.transaction(() => {
		for (const k of Object.values(KEY)) setSetting(db, k, null);
	})();
}

export function isConnected(db: DB): boolean {
	return getSetting(db, KEY.access) !== null;
}

export interface SfAccountLine {
	id: string;
	org: string;
	name: string;
	balance: number | null;
	balanceDate: string | null;
	accountId: number | null;
	leftOut: boolean;
	/** What it brings once linked: rows for a budget account, the balance for tracking. */
	brings: 'transactions' | 'balance' | null;
}

export interface ConnectionState {
	connected: boolean;
	fetchedAt: string | null;
	problem: string | null;
	messages: string[];
	accounts: SfAccountLine[];
	/** SimpleFIN accounts not linked yet and not left out. */
	toLink: number;
	/** Banks that have sent nothing new for a while (see `quietBanks`). */
	quiet: QuietBank[];
}

export function connectionState(db: DB): ConnectionState {
	const accounts = (
		db
			.prepare(
				`SELECT s.*, a.on_budget FROM simplefin_accounts s
				 LEFT JOIN accounts a ON a.id = s.account_id
				 ORDER BY s.org, s.name`
			)
			.all() as {
			id: string;
			org: string;
			name: string;
			balance: number | null;
			balance_date: string | null;
			account_id: number | null;
			left_out: number;
			on_budget: number | null;
		}[]
	).map((r) => ({
		id: r.id,
		org: r.org,
		name: r.name,
		balance: r.balance,
		balanceDate: r.balance_date,
		accountId: r.account_id,
		leftOut: !!r.left_out,
		brings: (r.account_id === null
			? null
			: r.on_budget
				? 'transactions'
				: 'balance') as SfAccountLine['brings']
	}));
	return {
		connected: isConnected(db),
		fetchedAt: getSetting(db, KEY.fetchedAt),
		problem: getSetting(db, KEY.problem),
		messages: JSON.parse(getSetting(db, KEY.messages) ?? '[]') as string[],
		accounts,
		toLink: accounts.filter((a) => a.accountId === null && !a.leftOut).length,
		quiet: quietBanks(db, dayOf(Date.now() / 1000))
	};
}

/**
 * Link a SimpleFIN account to a Tanuki account, or leave it out (accountId null). Linking to
 * an account another SimpleFIN account already brings in moves the link (`movedFrom`).
 */
export function linkAccount(
	db: DB,
	sfId: string,
	accountId: number | null
): { movedFrom: string | null } {
	const row = db.prepare('SELECT id, account_id FROM simplefin_accounts WHERE id = ?').get(sfId) as
		{ id: string; account_id: number | null } | undefined;
	if (!row) throw new SimplefinProblem('That SimpleFIN account is no longer listed.');
	if (accountId !== null) {
		const a = db.prepare('SELECT closed FROM accounts WHERE id = ?').get(accountId) as
			{ closed: number } | undefined;
		if (!a) throw new SimplefinProblem('No such account.');
		if (a.closed) throw new SimplefinProblem('That account is closed.');
	}
	let movedFrom: string | null = null;
	db.transaction(() => {
		// The account was linked to another SimpleFIN account: usually the same bank
		// account, listed again after reconnecting the bank on SimpleFIN Bridge. The new one
		// takes over and the old one is left out.
		if (accountId !== null) {
			const other = db
				.prepare('SELECT id, name FROM simplefin_accounts WHERE account_id = ? AND id <> ?')
				.get(accountId, sfId) as { id: string; name: string } | undefined;
			if (other) {
				db.prepare(
					'UPDATE simplefin_accounts SET account_id = NULL, left_out = 1, synced_from = NULL WHERE id = ?'
				).run(other.id);
				movedFrom = other.name;
			}
		}
		db.prepare(
			`UPDATE simplefin_accounts SET account_id = ?, left_out = ?,
			   synced_from = CASE WHEN account_id IS ? THEN synced_from ELSE NULL END
			 WHERE id = ?`
		).run(accountId, accountId === null ? 1 : 0, accountId, sfId);
	})();
	return { movedFrom };
}

/** Where a fetch starts: the last SYNC_DAYS, or further back for an account linked since
 * the last fetch (from its latest row, less the same overlap), never more than 90 days. */
export function fetchStart(db: DB, now: Date): Date {
	const day = 86_400_000;
	let start = now.getTime() - SYNC_DAYS * day;
	const firsts = db
		.prepare(
			`SELECT (SELECT MAX(t.date) FROM transactions t WHERE t.account_id = s.account_id
			         AND t.date <= ?) AS latest
			 FROM simplefin_accounts s JOIN accounts a ON a.id = s.account_id
			 WHERE s.synced_from IS NULL AND a.on_budget = 1 AND a.closed = 0`
		)
		.all(dayOf(now.getTime() / 1000)) as { latest: string | null }[];
	for (const f of firsts) {
		const from = f.latest ? Date.parse(f.latest) - SYNC_DAYS * day : 0;
		start = Math.min(start, from);
	}
	// A bank that went quiet (it needed reconnecting): back to before its last news, so
	// the days it missed come in once it's working again.
	const quiet = db
		.prepare(
			`SELECT MIN(s.balance_date) FROM simplefin_accounts s JOIN accounts a ON a.id = s.account_id
			 WHERE s.synced_from IS NOT NULL AND s.left_out = 0 AND a.closed = 0
			   AND s.balance_date IS NOT NULL`
		)
		.pluck()
		.get() as string | null;
	if (quiet) start = Math.min(start, Date.parse(quiet) - SYNC_DAYS * day);
	return new Date(Math.max(start, now.getTime() - MAX_DAYS * day));
}

/** Talk to SimpleFIN. Changes nothing; a problem is thrown as SimplefinProblem. */
export async function fetchFromBank(db: DB, now: Date, fetchFn: typeof fetch = fetch) {
	const stored = getSetting(db, KEY.access);
	if (!stored) throw new SimplefinProblem('Not connected to SimpleFIN.');
	return fetchAccounts(decrypt(stored), fetchStart(db, now), fetchFn);
}

/** Remember that a fetch failed, so Settings and the Inbox can say so. */
export function recordProblem(db: DB, problem: string) {
	setSetting(db, KEY.problem, problem);
}

export interface FetchSummary {
	added: number;
	/** New SimpleFIN accounts waiting to be linked. */
	toLink: number;
}

/** Bring a fetch's result into the household's data. One database transaction. */
export function applyFetch(db: DB, result: SfResult, now: Date): FetchSummary {
	const today = dayOf(now.getTime() / 1000);
	const batch = `${now.toISOString()}-simplefin-${randomUUID().slice(0, 8)}`;
	let added = 0;
	db.transaction(() => {
		const upsert = db.prepare(
			`INSERT INTO simplefin_accounts (id, org, name, currency, balance, balance_date, seen_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET org = excluded.org, name = excluded.name,
			   currency = excluded.currency, balance = excluded.balance,
			   balance_date = excluded.balance_date, seen_at = excluded.seen_at`
		);
		for (const a of result.accounts) {
			const date = dayOf(a['balance-date']);
			upsert.run(
				a.id,
				a.org?.name || a.org?.domain || 'Bank',
				a.name,
				a.currency,
				cents(a.balance),
				date > today ? today : date,
				now.toISOString()
			);
		}

		for (const a of result.accounts) {
			const link = db
				.prepare(
					`SELECT s.org, s.synced_from, s.balance, s.balance_date, t.id, t.name, t.kind,
					        t.on_budget, t.closed
					 FROM simplefin_accounts s JOIN accounts t ON t.id = s.account_id
					 WHERE s.id = ? AND s.left_out = 0`
				)
				.get(a.id) as
				| {
						org: string;
						synced_from: string | null;
						balance: number;
						balance_date: string;
						id: number;
						name: string;
						kind: string;
						on_budget: number;
						closed: number;
				  }
				| undefined;
			if (!link || link.closed) continue;

			if (link.on_budget) {
				let from = link.synced_from;
				if (!from) {
					const latest = db
						.prepare('SELECT MAX(date) FROM transactions WHERE account_id = ? AND date <= ?')
						.pluck()
						.get(link.id, today) as string | null;
					from = latest ? shiftDays(latest, -SYNC_DAYS) : shiftDays(today, -MAX_DAYS);
					db.prepare('UPDATE simplefin_accounts SET synced_from = ? WHERE id = ?').run(from, a.id);
				}
				const file = toBankFile(a, from);
				// First fetch since linking: if this replaces an earlier SimpleFIN account for
				// the same bank account, the rows it already brought come back under new IDs.
				if (!link.synced_from) file.newIds = true;
				importFetched(db, batch, `${link.org}: ${a.name}`, file, link.id);
			} else if (link.kind === 'loan') {
				if (takeLoanBalance(db, link.id, link.balance_date, link.balance, today))
					recordBankBalance(db, link.id, link.balance_date, link.balance);
			} else if (link.balance_date <= today) {
				updateBalance(db, link.id, link.balance_date, link.balance);
				recordBankBalance(db, link.id, link.balance_date, link.balance);
			}
		}

		finishBatch(db);
		added = db
			.prepare('SELECT COALESCE(SUM(added), 0) FROM import_files WHERE batch = ?')
			.pluck()
			.get(batch) as number;
		// A daily fetch that found nothing new and agrees with the bank isn't news.
		db.prepare(
			`DELETE FROM import_files WHERE batch = ? AND added = 0 AND matched = 0
			   AND (balance_ok IS NULL OR balance_ok = 1)`
		).run(batch);

		setSetting(db, KEY.fetchedAt, now.toISOString());
		setSetting(db, KEY.problem, null);
		setSetting(db, KEY.messages, JSON.stringify(result.messages));
	})();
	return { added, toLink: connectionState(db).toLink };
}

/**
 * The lender's balance from the bank, when it differs from Tanuki's. Not while a payment
 * made in the last few days may still be on its way to the bank's figure.
 */
function takeLoanBalance(
	db: DB,
	accountId: number,
	date: string,
	balance: number,
	today: string
): boolean {
	if (!db.prepare('SELECT 1 FROM loans WHERE account_id = ?').get(accountId)) return false;
	const tanuki = db
		.prepare('SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account_id = ? AND date <= ?')
		.pluck()
		.get(accountId, date) as number;
	if (tanuki === balance) return true;
	if (balance > 0) return false;
	const recentPayment = db
		.prepare(
			`SELECT 1 FROM loan_payments WHERE account_id = ? AND due_date <= ?
			   AND julianday(?) - julianday(due_date) < ?`
		)
		.get(accountId, date, date, LOAN_POSTING_DAYS);
	if (recentPayment) return false;
	setLenderBalance(db, accountId, date, -balance, today);
	return true;
}

function shiftDays(date: string, days: number): string {
	const d = new Date(`${date}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/** Fetch and bring in, saving any problem. For the Fetch now button and the daily run. */
export async function fetchNow(
	db: DB,
	options: { now?: Date; fetchFn?: typeof fetch } = {}
): Promise<FetchSummary> {
	const now = options.now ?? new Date();
	try {
		const result = await fetchFromBank(db, now, options.fetchFn);
		return applyFetch(db, result, now);
	} catch (e) {
		if (e instanceof SimplefinProblem || e instanceof SecretProblem) {
			recordProblem(db, e.message);
			throw new SimplefinProblem(e.message);
		}
		throw e;
	}
}

/** How long after the last fetch the next one runs by itself. */
export const DAILY_HOURS = 20;

/** Whether this household is due its daily fetch: connected, not fetched for a while, and not
 * left with a problem only the household can fix (a token SimpleFIN no longer accepts). */
export function dueForFetch(db: DB, now = new Date()): boolean {
	if (!isConnected(db)) return false;
	const last = getSetting(db, KEY.fetchedAt);
	return !last || now.getTime() - Date.parse(last) >= DAILY_HOURS * 3_600_000;
}

/**
 * The daily fetch for one household, run in the background. The network wait happens first;
 * only the saving is one undo step, and it waits its turn if someone is mid-change.
 */
export async function dailyFetch(db: DB, now = new Date(), fetchFn?: typeof fetch) {
	if (!dueForFetch(db, now)) return null;
	let result: SfResult;
	try {
		result = await fetchFromBank(db, now, fetchFn);
	} catch (e) {
		if (e instanceof SimplefinProblem || e instanceof SecretProblem) {
			if (recordingStep(db)) return null;
			recordProblem(db, e.message);
			// Counts as tried, so a lasting problem isn't retried every few minutes.
			setSetting(db, KEY.fetchedAt, now.toISOString());
			return null;
		}
		throw e;
	}
	if (recordingStep(db)) return null; // a page change is being saved; try again next time
	return recordStep(db, 'Fetched from SimpleFIN', () => applyFetch(db, result, now));
}
