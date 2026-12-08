/** Words and numbers for the budget screen. Safe for the browser (no server code). */
import { monthLabel, plainAmount } from '#lib/format.ts';
import { formatMoney } from '#lib/money.ts';
import type { TargetStatus } from '#lib/server/budget/targets.ts';

export const WEEKDAYS = [
	'Monday',
	'Tuesday',
	'Wednesday',
	'Thursday',
	'Friday',
	'Saturday',
	'Sunday'
];
export const MONTHS = Array.from(
	{ length: 12 },
	(_, i) => monthLabel(`2000-${String(i + 1).padStart(2, '0')}`).split(' ')[0]
);

/** A weekly target is stored as any date on its weekday: 3 Jan 2000 was a Monday. */
export const weekdayDate = (i: number) => `2000-01-${String(3 + i).padStart(2, '0')}`;
export const weekdayOf = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

/** Assigned as typed: '1168.40', '-957.90', '0.00'. */
export const typed = (cents: number) => (cents < 0 ? '-' : '') + plainAmount(cents);

/** 1 → '1st', 22 → '22nd'; 31 is the month's last day. */
export function ordinal(n: number): string {
	if (n === 31) return 'last day';
	const end =
		n % 10 === 1 && n !== 11
			? 'st'
			: n % 10 === 2 && n !== 12
				? 'nd'
				: n % 10 === 3 && n !== 13
					? 'rd'
					: 'th';
	return `${n}${end}`;
}

/** '2027-07-02' → 'July 2' (with the year when asked). */
export function dayLabel(date: string, withYear = false): string {
	const [y, m, d] = date.split('-').map(Number);
	return `${MONTHS[m - 1]} ${d}${withYear ? `, ${y}` : ''}`;
}

/** What the target is, in a few words: "$1,168.39 every 2 weeks". */
export function targetWhat(t: TargetStatus): string {
	const amount = (t.mode === 'refill' ? 'Refill up to ' : '') + formatMoney(t.amount);
	switch (t.kind) {
		case 'weekly':
			return `${amount} every ${WEEKDAYS[weekdayOf(t.startDate!)]}`;
		case 'biweekly':
			return `${amount} every 2 weeks`;
		case 'monthly':
			if ((t.everyMonths ?? 1) > 1)
				return `${formatMoney(t.amount)} every ${t.everyMonths} months${t.dueOn ? `, next ${dayLabel(t.dueOn)}` : ''}`;
			return `${amount} a month${t.dueDay ? `, due on the ${ordinal(t.dueDay)}` : ''}`;
		case 'yearly':
			return `${formatMoney(t.amount)} every ${t.dueOn ? dayLabel(t.dueOn) : MONTHS[t.monthOfYear! - 1]}`;
		case 'by_date':
			return `${formatMoney(t.amount)} by ${dayLabel(t.dueOn!, true)}`;
	}
}

const SHORT_MONTHS = MONTHS.map((m) => m.slice(0, 3));
/** '2027-01-02' → 'Jan 2' (with the year when asked). */
const shortDay = (date: string, withYear = false) => {
	const [y, m, d] = date.split('-').map(Number);
	return `${SHORT_MONTHS[m - 1]} ${d}${withYear ? `, ${y}` : ''}`;
};
const dueDayShort = (day: number) => (day === 31 ? 'last day' : ordinal(day));

/**
 * The short line under a category on the budget list, to fit on one line:
 * "Refill to $54.81 · due last day · funded". The side panel has the full sentence.
 */
export function targetShort(t: TargetStatus): string {
	const money = formatMoney(t.amount);
	const refill = t.mode === 'refill' ? `Refill to ${money}` : money;
	let what: string;
	switch (t.kind) {
		case 'weekly':
			what = `${refill} every ${WEEKDAYS[weekdayOf(t.startDate!)].slice(0, 3)}${t.times ? ` · ${t.times}×` : ' · none this month'}`;
			break;
		case 'biweekly':
			what = `${refill} biweekly${t.times ? ` · ${t.times}×` : ' · none this month'}`;
			break;
		case 'monthly':
			what =
				(t.everyMonths ?? 1) > 1
					? `${money} every ${t.everyMonths} mo${t.dueOn ? ` · next ${shortDay(t.dueOn)}` : ''}`
					: `${t.mode === 'refill' ? refill : `${money} a month`}${t.dueDay ? ` · due ${dueDayShort(t.dueDay)}` : ''}`;
			break;
		case 'yearly':
			what = `${money} every ${t.dueOn ? shortDay(t.dueOn) : SHORT_MONTHS[t.monthOfYear! - 1]}`;
			break;
		case 'by_date':
			what = `${money} by ${shortDay(t.dueOn!, true)}`;
			break;
	}
	return `${what} · ${t.needed ? `${formatMoney(t.needed)} to go` : 'funded'}`;
}

/** The one line under a category: "$1,168.39 every 2 weeks · 2× this month ($2,336.78) · funded". */
export function targetLine(t: TargetStatus): string {
	const extra =
		t.kind === 'weekly' || t.kind === 'biweekly'
			? t.times === 0
				? ' · none this month'
				: ` · ${t.times === 1 ? 'once' : `${t.times}×`} this month (${formatMoney(t.perMonth)})`
			: t.kind === 'yearly' || t.kind === 'by_date' || (t.everyMonths ?? 1) > 1
				? ` · ${formatMoney(t.perMonth)} a month`
				: '';
	return `${targetWhat(t)}${extra} · ${t.needed ? `${formatMoney(t.needed)} more this month` : 'funded'}`;
}

const DAY = 86_400_000;

/**
 * Unfunded and due within a week (or already past) this month: say so. Only for the month
 * you're in, counted from today.
 */
export function dueSoon(
	t: TargetStatus,
	viewing: string,
	current: string,
	today: string
): string | null {
	if (!t.needed || !t.dueOn || viewing !== current || t.dueOn.slice(0, 7) !== current) return null;
	const days = Math.round((Date.parse(t.dueOn) - Date.parse(today)) / DAY);
	if (days > 7) return null;
	if (days < 0) return `was due ${dayLabel(t.dueOn)}`;
	return days === 0 ? 'due today' : `due in ${days} day${days === 1 ? '' : 's'}`;
}

export const AUTO_LABELS = {
	underfunded: 'Underfunded',
	overfunded: 'Overfunded: back to Ready to Assign',
	lastAssigned: 'Assigned last month',
	lastSpent: 'Spent last month',
	avgAssigned: 'Average assigned',
	avgSpent: 'Average spent',
	resetAvailable: 'Reset available amount',
	resetAssigned: 'Reset assigned amount'
} as const;
