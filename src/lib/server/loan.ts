/**
 * Loans with a payment schedule, such as a mortgage (DESIGN.md D5).
 *
 * - You give the yearly rate and how it compounds, the payment and how often, one payment
 *   date (the schedule runs every week, two weeks or month from it), and the lender's
 *   balance on a date.
 * - From then on Tanuki works out each payment as it falls due: interest accrues daily at
 *   the yearly rate compounded twice a year (Canadian fixed) or monthly, on what was owed
 *   since the previous payment; the rest of the payment is principal. The principal is
 *   recorded on the loan account, so its balance goes down like the lender's.
 * - Entering the lender's balance again records any difference as a correction and works
 *   out the payments after it afresh. Anything else paid onto the loan (an extra payment)
 *   lowers the balance the next interest is worked out on.
 * - The budget isn't touched: the payment itself is spending in your own budget account
 *   (DESIGN.md D5: the whole payment stays in its category).
 */
import { formatMoney, type Cents } from '../money.ts';
import type { DB } from './db/index.ts';

export class LoanProblem extends Error {}

import {
	DAY,
	iso,
	utc,
	daysBetween,
	firstDueAfter,
	interestFor,
	stepDue,
	type Compounding,
	type Frequency
} from '../loanmath.ts';

export {
	firstDueAfter,
	interestFor,
	stepDue,
	type Compounding,
	type Frequency
} from '../loanmath.ts';

export interface LoanSetup {
	/** Yearly rate in hundredths of a percent: 399 = 3.99%. */
	rateBp: number;
	compounding: Compounding;
	payment: Cents;
	frequency: Frequency;
	/** Any payment date: the schedule runs back and forward from it. */
	nextDue: string;
	maturityDate: string | null;
}

export interface LoanPayment {
	dueDate: string;
	payment: Cents;
	interest: Cents;
	principal: Cents;
	balanceAfter: Cents;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

interface LoanRow {
	account_id: number;
	rate_bp: number;
	compounding: Compounding;
	payment: number;
	frequency: Frequency;
	next_due: string;
	maturity_date: string | null;
	prepay_lump_per_year: number | null;
	prepay_increase_pct: number | null;
}

function loanRow(db: DB, accountId: number): LoanRow | undefined {
	return db.prepare('SELECT * FROM loans WHERE account_id = ?').get(accountId) as
		LoanRow | undefined;
}

/** What's owed on the account at the end of `date` (positive). */
function owedOn(db: DB, accountId: number, date: string): Cents {
	return -(db
		.prepare('SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account_id = ? AND date <= ?')
		.pluck()
		.get(accountId, date) as number);
}

/** The date of the latest lender's balance (corrections start the schedule afresh). */
function latestBalanceDate(db: DB, accountId: number): string | null {
	return db
		.prepare(
			`SELECT MAX(date) FROM transactions WHERE account_id = ? AND source = 'loan'
			   AND source_ref LIKE 'loan:balance:%'`
		)
		.pluck()
		.get(accountId) as string | null;
}

/** Take back the worked-out payments due after `date` (to work them out again). */
function dropPaymentsAfter(db: DB, accountId: number, date: string) {
	const ids = db
		.prepare('SELECT transaction_id FROM loan_payments WHERE account_id = ? AND due_date > ?')
		.pluck()
		.all(accountId, date) as number[];
	db.prepare('DELETE FROM loan_payments WHERE account_id = ? AND due_date > ?').run(
		accountId,
		date
	);
	for (const id of ids) db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
}

/**
 * Work out every payment that has fallen due by `today` and isn't recorded yet. Safe to
 * call often (each page load does).
 */
export function syncLoan(db: DB, accountId: number, today: string) {
	const l = loanRow(db, accountId);
	if (!l) return;
	const since = latestBalanceDate(db, accountId);
	if (!since) return;
	db.transaction(() => {
		const last = db
			.prepare('SELECT MAX(due_date) FROM loan_payments WHERE account_id = ?')
			.pluck()
			.get(accountId) as string | null;
		let due = firstDueAfter(l.next_due, l.frequency, last && last > since ? last : since);
		const insert = db.prepare(
			`INSERT INTO transactions (account_id, date, payee, memo, amount, cleared, kind, source,
			   source_ref, approved)
			 VALUES (?, ?, 'Payment: principal', ?, ?, 'cleared', 'adjustment', 'loan', ?, 1)`
		);
		const record = db.prepare(
			`INSERT INTO loan_payments (account_id, due_date, payment, interest, principal,
			   balance_after, transaction_id) VALUES (?, ?, ?, ?, ?, ?, ?)`
		);
		while (due <= today) {
			// What was owed going into this payment: everything up to the day before.
			const owed = owedOn(db, accountId, iso(utc(due) - DAY));
			if (owed <= 0) break;
			const days = daysBetween(stepDue(due, l.frequency, -1), due);
			const interest = interestFor(owed, l.rate_bp, l.compounding, days);
			const principal = Math.min(l.payment - interest, owed);
			const memo = `Interest ${formatMoney(interest)} of the ${formatMoney(l.payment)} payment`;
			const id = Number(insert.run(accountId, due, memo, principal, `loan:${due}`).lastInsertRowid);
			record.run(accountId, due, l.payment, interest, principal, owed - principal, id);
			due = stepDue(due, l.frequency, 1);
		}
	})();
}

/** Every loan account: bring its payments up to date. */
export function syncLoans(db: DB, today: string) {
	for (const id of db.prepare('SELECT account_id FROM loans').pluck().all() as number[])
		syncLoan(db, id, today);
}

/**
 * Record the lender's balance on a date. The difference from Tanuki's figure is recorded
 * as a correction, and the payments after it are worked out again.
 */
export function setLenderBalance(
	db: DB,
	accountId: number,
	date: string,
	owed: Cents,
	today: string
) {
	if (!loanRow(db, accountId)) throw new LoanProblem('Set up the payments first.');
	if (!DATE.test(date)) throw new LoanProblem('Pick the date of the balance.');
	if (!Number.isInteger(owed) || owed < 0) throw new LoanProblem('Enter the balance still owed.');
	db.transaction(() => {
		dropPaymentsAfter(db, accountId, date);
		db.prepare(`DELETE FROM transactions WHERE account_id = ? AND source_ref = ?`).run(
			accountId,
			`loan:balance:${date}`
		);
		const diff = owedOn(db, accountId, date) - owed;
		db.prepare(
			`INSERT INTO transactions (account_id, date, payee, memo, amount, cleared, kind, source,
			   source_ref, approved)
			 VALUES (?, ?, 'Lender''s balance', ?, ?, 'reconciled', 'adjustment', 'loan', ?, 1)`
		).run(
			accountId,
			date,
			`${formatMoney(owed)} owed, from the lender`,
			diff,
			`loan:balance:${date}`
		);
		syncLoan(db, accountId, today);
	})();
}

/**
 * Set up (or change) a loan's payments, starting from the lender's balance on a date.
 * Balance adjustments made earlier for dates after that (e.g. reconciliations imported
 * from YNAB) are replaced by the worked-out payments.
 */
export function setUpLoan(
	db: DB,
	accountId: number,
	setup: LoanSetup,
	balance: { date: string; owed: Cents },
	today: string
) {
	const a = db.prepare('SELECT kind FROM accounts WHERE id = ?').get(accountId) as
		{ kind: string } | undefined;
	if (!a || a.kind !== 'loan') throw new LoanProblem('Only a loan account has payments.');
	if (!(setup.rateBp >= 0 && setup.rateBp < 10_000))
		throw new LoanProblem('Enter the interest rate.');
	if (!(setup.payment > 0)) throw new LoanProblem('Enter the payment.');
	if (!DATE.test(setup.nextDue)) throw new LoanProblem('Pick a payment date.');
	if (setup.maturityDate && !DATE.test(setup.maturityDate))
		throw new LoanProblem('Pick the maturity date.');
	db.transaction(() => {
		db.prepare(
			`INSERT INTO loans (account_id, rate_bp, compounding, payment, frequency, next_due, maturity_date)
			 VALUES (?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT (account_id) DO UPDATE SET rate_bp = excluded.rate_bp,
			   compounding = excluded.compounding, payment = excluded.payment,
			   frequency = excluded.frequency, next_due = excluded.next_due,
			   maturity_date = excluded.maturity_date`
		).run(
			accountId,
			setup.rateBp,
			setup.compounding,
			setup.payment,
			setup.frequency,
			setup.nextDue,
			setup.maturityDate
		);
		dropPaymentsAfter(db, accountId, balance.date);
		db.prepare(
			`DELETE FROM transactions WHERE account_id = ? AND kind = 'adjustment' AND date > ?
			   AND COALESCE(source, '') <> 'loan'`
		).run(accountId, balance.date);
		setLenderBalance(db, accountId, balance.date, balance.owed, today);
	})();
}

export interface LoanSummary extends LoanSetup {
	owed: Cents;
	payments: LoanPayment[];
	/** The next few payments, worked out ahead. */
	upcoming: LoanPayment[];
	interestThisYear: Cents;
	/** When the balance reaches zero at this rate and payment (null: never, or too far). */
	paidOffOn: string | null;
	lenderBalances: { date: string; owed: Cents; correction: Cents }[];
	/** The lender's prepayment limits, if entered. */
	limits: { lumpPerYear: Cents | null; increasePct: number | null };
}

/** Save the lender's prepayment limits (either can be left blank). */
export function setLoanLimits(
	db: DB,
	accountId: number,
	limits: { lumpPerYear: Cents | null; increasePct: number | null }
) {
	if (limits.lumpPerYear !== null && limits.lumpPerYear < 0)
		throw new LoanProblem('Enter the lump sum limit, or leave it blank.');
	if (limits.increasePct !== null && !(limits.increasePct >= 0 && limits.increasePct <= 1000))
		throw new LoanProblem('Enter the payment increase limit as a percent, or leave it blank.');
	const r = db
		.prepare(
			'UPDATE loans SET prepay_lump_per_year = ?, prepay_increase_pct = ? WHERE account_id = ?'
		)
		.run(limits.lumpPerYear, limits.increasePct, accountId);
	if (!r.changes) throw new LoanProblem('Set up the payments first.');
}

/** Everything the loan's page shows. */
export function loanSummary(db: DB, accountId: number, today: string): LoanSummary | null {
	const l = loanRow(db, accountId);
	if (!l) return null;
	const owed = owedOn(db, accountId, today);
	const payments = db
		.prepare(
			`SELECT due_date AS dueDate, payment, interest, principal, balance_after AS balanceAfter
				 FROM loan_payments WHERE account_id = ? ORDER BY due_date DESC`
		)
		.all(accountId) as LoanPayment[];
	// Ahead: the schedule played forward from what's owed today.
	const ahead: LoanPayment[] = [];
	let balance = owed;
	let due = firstDueAfter(l.next_due, l.frequency, today);
	let paidOffOn: string | null = null;
	for (let i = 0; i < 1200 && balance > 0; i++) {
		const days = daysBetween(stepDue(due, l.frequency, -1), due);
		const interest = interestFor(balance, l.rate_bp, l.compounding, days);
		const principal = Math.min(l.payment - interest, balance);
		if (principal <= 0) break;
		balance -= principal;
		if (ahead.length < 3)
			ahead.push({
				dueDate: due,
				payment: principal + interest,
				interest,
				principal,
				balanceAfter: balance
			});
		if (balance <= 0) paidOffOn = due;
		due = stepDue(due, l.frequency, 1);
	}
	const year = today.slice(0, 4);
	return {
		rateBp: l.rate_bp,
		compounding: l.compounding,
		payment: l.payment,
		frequency: l.frequency,
		nextDue: firstDueAfter(l.next_due, l.frequency, today),
		maturityDate: l.maturity_date,
		owed,
		payments,
		upcoming: ahead,
		interestThisYear: payments
			.filter((p) => p.dueDate.startsWith(year))
			.reduce((s, p) => s + p.interest, 0),
		paidOffOn,
		limits: { lumpPerYear: l.prepay_lump_per_year, increasePct: l.prepay_increase_pct },
		lenderBalances: (
			db
				.prepare(
					`SELECT date, amount, memo FROM transactions WHERE account_id = ? AND source = 'loan'
					   AND source_ref LIKE 'loan:balance:%' ORDER BY date DESC`
				)
				.all(accountId) as { date: string; amount: number; memo: string }[]
		).map((t) => ({ date: t.date, owed: owedOn(db, accountId, t.date), correction: t.amount }))
	};
}
