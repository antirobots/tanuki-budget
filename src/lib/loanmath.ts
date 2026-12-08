/**
 * Loan schedule maths, shared by the server (recording payments) and the browser (the
 * mortgage what-if). No database here.
 */
import type { Cents } from './money.ts';

export type Frequency = 'weekly' | 'biweekly' | 'monthly';
export type Compounding = 'semi_annual' | 'monthly';

export const DAY = 86_400_000;
export const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);
export const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((utc(b) - utc(a)) / DAY);

/** The payment date `n` payments after (or before, if negative) `date`. */
export function stepDue(date: string, frequency: Frequency, n: number): string {
	if (frequency !== 'monthly') return iso(utc(date) + n * (frequency === 'weekly' ? 7 : 14) * DAY);
	const [y, m, d] = date.split('-').map(Number);
	const i = y * 12 + (m - 1) + n;
	const year = Math.floor(i / 12);
	const month = (i % 12) + 1;
	const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
	return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** The first payment date after `date` on the schedule through `anchor`. */
export function firstDueAfter(anchor: string, frequency: Frequency, date: string): string {
	let d = anchor;
	while (d <= date) d = stepDue(d, frequency, 1);
	for (;;) {
		const before = stepDue(d, frequency, -1);
		if (before <= date) return d;
		d = before;
	}
}

/**
 * Interest on `balance` over `days`, accruing daily at the yearly rate compounded twice a
 * year or monthly. (Checked against a bank's fixed mortgage statement: exact to the cent.)
 */
export function interestFor(
	balance: Cents,
	rateBp: number,
	compounding: Compounding,
	days: number
): Cents {
	const r = rateBp / 10_000;
	const n = compounding === 'semi_annual' ? 2 : 12;
	return Math.round(balance * ((1 + r / n) ** ((n * days) / 365) - 1));
}
