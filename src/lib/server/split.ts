/**
 * Split accounts, settled per statement (DESIGN.md D2, D3).
 *
 * - Statements are recorded as the bank issues them: the statement date and its New
 *   Balance. (Banks close on different days and go by posting date, so Tanuki doesn't
 *   guess the periods.) Each covers the day after the previous statement up to its date.
 * - The partner's half of a statement is their percentage of its New Balance: what each
 *   of you actually pays. Their payments after it (until the next statement) count
 *   towards it.
 * - What the partner owes you (P2): a starting figure you confirm, plus their shares of
 *   charges since, less their payments and any settle-ups recorded another way.
 */
import type { Cents } from '../money.ts';
import type { DB } from './db/index.ts';
import { partnerBalance } from './ledger.ts';

export class SplitProblem extends Error {}

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (date: string, n: number) => iso(Date.parse(`${date}T00:00:00Z`) + n * DAY);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** That day in that month, or the month's last day if it's shorter. */
function dayIn(year: number, month: number, day: number): string {
	const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
	return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

/** The usual statement day on or after `date` (a guess at the next statement's date). */
export function nextClose(date: string, day: number): string {
	const [y, m] = date.split('-').map(Number);
	const here = dayIn(y, m, day);
	if (here >= date) return here;
	return m === 12 ? dayIn(y + 1, 1, day) : dayIn(y, m + 1, day);
}

export interface Statement {
	/** First and last day it covers (from is null for the first one recorded). */
	from: string | null;
	to: string;
	/** What the bank says is owed. */
	newBalance: Cents;
	/** Each person's part of it. */
	partnerHalf: Cents;
	yourHalf: Cents;
	/** The partner's payments after it, until the next statement. */
	partnerPaid: { date: string; amount: Cents }[];
}

/** Since the last statement: what Tanuki has so far (by its own dates). */
export interface OpenPeriod {
	from: string;
	/** The likely date of the next statement, if the usual day is known. */
	expected: string | null;
	charges: Cents;
	partnerShare: Cents;
}

interface SplitAccount {
	id: number;
	statement_day: number | null;
	partner_id: string;
	partner_name: string;
	partner_share_pct: number;
}

function splitAccount(db: DB, accountId: number): SplitAccount {
	const a = db
		.prepare(
			`SELECT a.id, a.statement_day, a.partner_id, a.partner_share_pct, p.name AS partner_name
			 FROM accounts a JOIN people p ON p.id = a.partner_id
			 WHERE a.id = ? AND a.role = 'split'`
		)
		.get(accountId) as SplitAccount | undefined;
	if (!a) throw new SplitProblem('Not a split account.');
	return a;
}

/** The partner's part of an amount, rounded to the nearest cent (half a cent up). */
const partOf = (amount: Cents, pct: number) => Math.round((amount * pct) / 100);

export function setStatementDay(db: DB, accountId: number, day: number) {
	splitAccount(db, accountId);
	if (!Number.isInteger(day) || day < 1 || day > 31)
		throw new SplitProblem('Pick a day from 1 to 31.');
	db.prepare('UPDATE accounts SET statement_day = ? WHERE id = ?').run(day, accountId);
}

/** Record a statement from the bank (or correct one): its date and New Balance. */
export function addStatement(db: DB, accountId: number, closeDate: string, newBalance: Cents) {
	splitAccount(db, accountId);
	if (!DATE.test(closeDate)) throw new SplitProblem('Pick the statement date.');
	if (!Number.isInteger(newBalance)) throw new SplitProblem('Enter the New Balance.');
	db.prepare(
		`INSERT INTO statements (account_id, close_date, new_balance) VALUES (?, ?, ?)
		 ON CONFLICT (account_id, close_date) DO UPDATE SET new_balance = excluded.new_balance`
	).run(accountId, closeDate, newBalance);
}

export function removeStatement(db: DB, accountId: number, closeDate: string) {
	db.prepare('DELETE FROM statements WHERE account_id = ? AND close_date = ?').run(
		accountId,
		closeDate
	);
}

/** The recorded statements, newest first, with what the partner has paid towards each. */
export function statements(db: DB, accountId: number, today: string, count = 12): Statement[] {
	const a = splitAccount(db, accountId);
	const rows = db
		.prepare(
			`SELECT close_date, new_balance FROM statements WHERE account_id = ?
			 ORDER BY close_date DESC LIMIT ?`
		)
		.all(accountId, count + 1) as { close_date: string; new_balance: number }[];
	const paid = db.prepare(
		`SELECT date, amount FROM transactions
		 WHERE account_id = ? AND kind = 'partner_payment' AND date > ? AND date <= ? ORDER BY date`
	);
	return rows.slice(0, count).map((r, i) => {
		const newer = rows[i - 1]?.close_date ?? today;
		const older = rows[i + 1]?.close_date ?? null;
		const partnerHalf = partOf(r.new_balance, a.partner_share_pct);
		return {
			from: older ? addDays(older, 1) : null,
			to: r.close_date,
			newBalance: r.new_balance,
			partnerHalf,
			yourHalf: r.new_balance - partnerHalf,
			partnerPaid: paid.all(accountId, r.close_date, newer) as Statement['partnerPaid']
		};
	});
}

/** Charges since the last recorded statement, and when the next one is likely. */
export function openPeriod(db: DB, accountId: number): OpenPeriod | null {
	const a = splitAccount(db, accountId);
	const last = db
		.prepare('SELECT MAX(close_date) FROM statements WHERE account_id = ?')
		.pluck()
		.get(accountId) as string | null;
	if (!last) return null;
	const from = addDays(last, 1);
	const c = db
		.prepare(
			`SELECT COALESCE(SUM(amount), 0) AS charges, COALESCE(SUM(partner_share), 0) AS share
			 FROM transactions WHERE account_id = ? AND kind = 'regular' AND date >= ?`
		)
		.get(accountId, from) as { charges: number; share: number };
	return {
		from,
		expected: a.statement_day ? nextClose(addDays(from, 20), a.statement_day) : null,
		charges: c.charges,
		partnerShare: c.share
	};
}

/**
 * A starting figure for what the partner owes: their half of the latest statement, as of
 * its date (they pay each statement after it arrives). You confirm it against the card.
 */
export function suggestedStart(
	db: DB,
	accountId: number,
	today: string
): { date: string; amount: Cents } | null {
	const [latest] = statements(db, accountId, today, 1);
	return latest ? { date: latest.to, amount: latest.partnerHalf } : null;
}

/** Set (or reset) where the partner's balance starts: they owe you `amount` on `date`. */
export function setPartnerStart(db: DB, accountId: number, date: string, amount: Cents) {
	const a = splitAccount(db, accountId);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new SplitProblem('Pick a date.');
	db.transaction(() => {
		db.prepare(`DELETE FROM partner_balance_entries WHERE person_id = ? AND kind = 'start'`).run(
			a.partner_id
		);
		db.prepare(
			`INSERT INTO partner_balance_entries (person_id, date, kind, amount, note)
			 VALUES (?, ?, 'start', ?, 'Confirmed starting balance')`
		).run(a.partner_id, date, amount);
	})();
}

/**
 * A debt settled some other way (cash, e-transfer): `amount` they paid you (positive
 * lowers what they owe), or a correction either way.
 */
export function recordSettleUp(
	db: DB,
	accountId: number,
	date: string,
	amount: Cents,
	note: string
) {
	const a = splitAccount(db, accountId);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new SplitProblem('Pick a date.');
	if (!amount) throw new SplitProblem('Enter an amount.');
	db.prepare(
		`INSERT INTO partner_balance_entries (person_id, date, kind, amount, note)
		 VALUES (?, ?, 'adjustment', ?, ?)`
	).run(a.partner_id, date, -amount, note.trim());
}

export interface SplitSummary {
	accountId: number;
	partnerName: string;
	statementDay: number | null;
	/** What the partner owes you now (negative: you owe them), or null before it starts. */
	owed: Cents | null;
	start: { date: string; amount: Cents } | null;
	lastPayment: { date: string; amount: Cents } | null;
	settleUps: { date: string; amount: Cents; note: string }[];
}

export function splitSummary(db: DB, accountId: number, today: string): SplitSummary {
	const a = splitAccount(db, accountId);
	const start = db
		.prepare(
			`SELECT date, amount FROM partner_balance_entries
			 WHERE person_id = ? AND kind = 'start' ORDER BY date DESC, id DESC LIMIT 1`
		)
		.get(a.partner_id) as { date: string; amount: number } | undefined;
	return {
		accountId,
		partnerName: a.partner_name,
		statementDay: a.statement_day,
		owed: partnerBalance(db, a.partner_id, today),
		start: start ?? null,
		lastPayment:
			(db
				.prepare(
					`SELECT date, amount FROM transactions
					 WHERE account_id = ? AND kind = 'partner_payment' ORDER BY date DESC, id DESC LIMIT 1`
				)
				.get(accountId) as { date: string; amount: number } | undefined) ?? null,
		settleUps: (
			db
				.prepare(
					`SELECT date, amount, note FROM partner_balance_entries
					 WHERE person_id = ? AND kind = 'adjustment' AND date >= ? ORDER BY date DESC, id DESC`
				)
				.all(a.partner_id, start?.date ?? '0000') as {
				date: string;
				amount: number;
				note: string;
			}[]
		).map((s) => ({ ...s, amount: -s.amount }))
	};
}

/** For the sidebar: what each partner owes on each split account that has started. */
export function partnerLines(
	db: DB,
	today: string
): { accountId: number; partnerName: string; owed: Cents }[] {
	return (
		db
			.prepare(`SELECT id FROM accounts WHERE role = 'split' AND closed = 0`)
			.pluck()
			.all() as number[]
	)
		.map((id) => splitSummary(db, id, today))
		.filter((s) => s.owed !== null)
		.map((s) => ({ accountId: s.accountId, partnerName: s.partnerName, owed: s.owed! }));
}
