/**
 * Mortgage what-if (DESIGN.md, Next ideas): play the loan forward from today's balance with
 * changes, and compare with today's plan. Nothing is saved; this runs in the browser.
 *
 * - Extra on each payment, from the next one.
 * - A lump sum on a date (once, or on that date every year).
 * - A different regular payment, from the next one.
 * - A different rate at renewal (the maturity date): as a bank does, the regular payment is
 *   reset so the loan is still paid off when it would have been at the old rate and payment.
 */
import type { Cents } from './money.ts';
import { daysBetween, interestFor, stepDue, type Compounding, type Frequency } from './loanmath.ts';

export interface LoanNow {
	/** What's owed today (positive). */
	owed: Cents;
	today: string;
	rateBp: number;
	compounding: Compounding;
	payment: Cents;
	frequency: Frequency;
	/** The next payment date after today. */
	nextDue: string;
	maturityDate: string | null;
}

export interface Changes {
	extra: Cents;
	lump: { date: string; amount: Cents; yearly: boolean } | null;
	/** A new regular payment (null: as it is). */
	payment: Cents | null;
	/** The rate from renewal on (null: as it is). */
	renewalRateBp: number | null;
}

export const NO_CHANGES: Changes = { extra: 0, lump: null, payment: null, renewalRateBp: null };

export interface Plan {
	/** The balance today and after each payment. */
	points: { date: string; balance: Cents }[];
	paidOffOn: string | null;
	/** Interest from today until it's paid off (or as far as worked out). */
	interest: Cents;
	balanceAtRenewal: Cents | null;
	/** The regular payment after renewal, if the rate changes then. */
	paymentAfterRenewal: Cents | null;
}

/** Far enough for any loan: 60 years of weekly payments. */
const MAX_PAYMENTS = 3200;

interface Step {
	balance: Cents;
	from: string;
	rateBp: number;
}

/** Interest from `s.from` to `to`, with lump sums on the way taken off as they land. */
function period(s: Step, to: string, lumps: Map<string, Cents>, loan: LoanNow) {
	let interest = 0;
	let { balance, from } = s;
	for (const [date, amount] of lumps)
		if (date > from && date <= to && balance > 0) {
			interest += interestFor(balance, s.rateBp, loan.compounding, daysBetween(from, date));
			balance = Math.max(0, balance - amount);
			from = date;
		}
	interest += interestFor(balance, s.rateBp, loan.compounding, daysBetween(from, to));
	return { interest, balance };
}

/** How many payments of `payment` pay off `balance` from `due` at `rateBp` (null: never). */
function paymentsToPayOff(
	loan: LoanNow,
	balance: Cents,
	due: string,
	rateBp: number,
	payment: Cents
) {
	let b = balance;
	let from = stepDue(due, loan.frequency, -1);
	for (let n = 1; n <= MAX_PAYMENTS; n++) {
		const interest = interestFor(b, rateBp, loan.compounding, daysBetween(from, due));
		if (payment - interest <= 0) return null;
		b -= payment - interest;
		if (b <= 0) return n;
		from = due;
		due = stepDue(due, loan.frequency, 1);
	}
	return null;
}

/** The smallest regular payment that pays off `balance` within `count` payments. */
function paymentFor(loan: LoanNow, balance: Cents, due: string, rateBp: number, count: number) {
	let lo = 1;
	let hi = balance + interestFor(balance, rateBp, loan.compounding, 400);
	while (lo < hi) {
		const mid = Math.floor((lo + hi) / 2);
		const n = paymentsToPayOff(loan, balance, due, rateBp, mid);
		if (n !== null && n <= count) hi = mid;
		else lo = mid + 1;
	}
	return lo;
}

export function playForward(loan: LoanNow, changes: Changes = NO_CHANGES): Plan {
	const lumps = new Map<string, Cents>();
	if (changes.lump && changes.lump.amount > 0 && changes.lump.date > loan.today) {
		let d = changes.lump.date;
		for (let i = 0; i < 60; i++) {
			lumps.set(d, (lumps.get(d) ?? 0) + changes.lump.amount);
			if (!changes.lump.yearly) break;
			d = stepDue(d, 'monthly', 12);
		}
	}
	let regular = changes.payment ?? loan.payment;
	let rateBp = loan.rateBp;
	let renewed = false;
	let balanceAtRenewal: Cents | null = null;
	let paymentAfterRenewal: Cents | null = null;
	const points = [{ date: loan.today, balance: loan.owed }];
	let balance = loan.owed;
	let from = stepDue(loan.nextDue, loan.frequency, -1);
	let due = loan.nextDue;
	let interest = 0;
	let paidOffOn: string | null = null;
	for (let n = 0; n < MAX_PAYMENTS && balance > 0; n++) {
		// Renewal: from the first payment after the maturity date.
		if (!renewed && loan.maturityDate && due > loan.maturityDate) {
			renewed = true;
			balanceAtRenewal = balance;
			if (changes.renewalRateBp !== null && changes.renewalRateBp !== loan.rateBp) {
				const left = paymentsToPayOff(loan, balance, due, rateBp, regular);
				rateBp = changes.renewalRateBp;
				if (left !== null) regular = paymentFor(loan, balance, due, rateBp, left);
				paymentAfterRenewal = regular;
			}
		}
		const p = period({ balance, from, rateBp }, due, lumps, loan);
		balance = p.balance;
		if (balance <= 0) {
			// Paid off by a lump sum before this payment was due.
			paidOffOn = [...lumps.keys()].filter((d) => d > from && d <= due).at(-1) ?? due;
			interest += p.interest;
			points.push({ date: paidOffOn, balance: 0 });
			break;
		}
		const principal = regular + changes.extra - p.interest;
		if (principal <= 0) break;
		interest += p.interest;
		balance = Math.max(0, balance - principal);
		points.push({ date: due, balance });
		if (balance === 0) paidOffOn = due;
		from = due;
		due = stepDue(due, loan.frequency, 1);
	}
	if (!renewed && loan.maturityDate && paidOffOn && paidOffOn > loan.maturityDate)
		balanceAtRenewal = balance;
	return { points, paidOffOn, interest, balanceAtRenewal, paymentAfterRenewal };
}

export interface Limits {
	/** The most you can pay as lump sums in a year. */
	lumpPerYear: Cents | null;
	/** How far the payment can be raised, in percent of today's payment. */
	increasePct: number | null;
}

/** What a scenario does that the lender's prepayment limits don't allow. */
export function overLimits(loan: LoanNow, changes: Changes, limits: Limits): string[] {
	const out: string[] = [];
	const money = (c: Cents) =>
		`$${(c / 100).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
	if (limits.lumpPerYear !== null && changes.lump && changes.lump.amount > limits.lumpPerYear)
		out.push(
			`The lump sum of ${money(changes.lump.amount)} is more than the ${money(limits.lumpPerYear)} a year your lender allows.`
		);
	if (limits.increasePct !== null) {
		const most = Math.round(loan.payment * (1 + limits.increasePct / 100));
		const paying = (changes.payment ?? loan.payment) + changes.extra;
		if (paying > most)
			out.push(
				`Paying ${money(paying)} each time is more than your lender's ${limits.increasePct}% increase allows (up to ${money(most)}).`
			);
	}
	return out;
}
