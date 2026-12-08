/**
 * Category targets (DESIGN.md D8).
 *
 * - **Weekly / every 2 weeks / monthly**: the month asks for the amount once for each
 *   date that falls in it (a month has 4 or 5 Fridays, 2 or 3 fortnightly dates; monthly
 *   is once). "Set aside" assigns that every month, whatever is left over. "Refill"
 *   only tops the category up to it: what's left from last month counts.
 * - **Every few months** ("$40 every 2 months, next on January 2"): saves up for each
 *   time it's due, the same way as yearly below.
 * - **Yearly** ("$X every July 2") and **by a date** ("$X by July 2, 2027"): have $X
 *   available by then. Money already spent from the category since the last time it was
 *   due counts as funded (it went where it was meant to), as in YNAB. What's still
 *   missing, not counting this month's assigning, is spread evenly over the months left,
 *   this one included. A yearly target then starts again for the next year.
 *
 * The day a bill is due doesn't change how much a month asks for (as in YNAB); it's shown,
 * and used to warn when a bill is close and not yet funded.
 *
 * **More than needed** (`extra`): money beyond what the target still wants the category
 * to hold. For a bill that repeats within the month, that's this month's amount less
 * what's been spent this month; for one that saves up (every few months, yearly, by a
 * date), the full amount less what's been spent since it was last due. A "set aside
 * another" target means to keep what's left from earlier months, so only what's assigned
 * this month beyond the amount counts. Taking the extra back never leaves the target
 * needing more, and filling what it needs never makes extra.
 */
import type { Cents } from '../../money.ts';
import type { DB } from '../db/index.ts';
import type { Month } from './budget.ts';

export type TargetKind = 'weekly' | 'biweekly' | 'monthly' | 'yearly' | 'by_date';

export interface TargetInput {
	kind: TargetKind;
	amount: Cents;
	mode: 'set_aside' | 'refill';
	/** Weekly: any date on the right weekday. Every 2 weeks: one of the dates. */
	startDate: string | null;
	/** By a date: 'YYYY-MM-DD'. */
	dueDate: string | null;
	/** Yearly: 1–12. */
	monthOfYear: number | null;
	/** Monthly and yearly: the day of the month it's due (optional; 31 = the last day). */
	dueDay: number | null;
	/** Monthly: every how many months (null or 1: every month). */
	everyMonths: number | null;
	/** Monthly every few months: one of the dates it's due, 'YYYY-MM-DD'. */
	firstDue: string | null;
}

/** Targets that save up for a date rather than asking for the same every month. */
export const savesUp = (t: TargetInput) =>
	t.kind === 'yearly' || t.kind === 'by_date' || (t.kind === 'monthly' && (t.everyMonths ?? 1) > 1);

export interface TargetStatus extends TargetInput {
	/** Weekly and every 2 weeks: how many dates fall in this month. */
	times: number;
	/** What this month should get (or hold, for refill). */
	perMonth: Cents;
	/** For yearly and by-a-date: the month the money is due. */
	due: Month | null;
	/** When it's next due, on or after the start of this month, if known. */
	dueOn: string | null;
	/** Still to assign this month (0 when funded). */
	needed: Cents;
	/** 0–1, for the progress bar. */
	progress: number;
	/** Money beyond what the target still needs the category to hold (0 if none). */
	extra: Cents;
}

const DAY = 86_400_000;
const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);

const monthsBetween = (from: Month, to: Month) => {
	const [y1, m1] = from.split('-').map(Number);
	const [y2, m2] = to.split('-').map(Number);
	return y2 * 12 + m2 - (y1 * 12 + m1);
};

/** How many dates, every `everyDays` days from `start`, fall in `month` (none before start). */
export function datesInMonth(start: string, everyDays: number, month: Month): number {
	const [y, m] = month.split('-').map(Number);
	const first = Date.UTC(y, m - 1, 1);
	const last = Date.UTC(y, m, 0);
	const s = utc(start);
	let n = 0;
	for (let d = first; d <= last; d += DAY) {
		const days = Math.round((d - s) / DAY);
		if (days >= 0 && days % everyDays === 0) n++;
	}
	return n;
}

/** That day in that month, or the month's last day if it's shorter. */
function dayIn(month: Month, day: number): string {
	const [y, m] = month.split('-').map(Number);
	const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
	return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

/** The next time an every-few-months target falls due: this month or later. */
function nextEvery(firstDue: string, every: number, month: Month): Month {
	const first = firstDue.slice(0, 7);
	const gap = monthsBetween(first, month);
	const steps = gap <= 0 ? 0 : Math.ceil(gap / every);
	return addMonthsTo(first, steps * every);
}

const addMonthsTo = (month: Month, n: number): Month => {
	const [y, m] = month.split('-').map(Number);
	const i = y * 12 + (m - 1) + n;
	return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
};

/** The next time a yearly target falls due: this month or later. */
function nextYearly(monthOfYear: number, month: Month): Month {
	const [y, m] = month.split('-').map(Number);
	const year = monthOfYear >= m ? y : y + 1;
	return `${year}-${String(monthOfYear).padStart(2, '0')}`;
}

/**
 * How a category stands against its target this month, given what's assigned this
 * month, its Available, and this month's activity.
 */
export function targetStatus(
	t: TargetInput,
	month: Month,
	assigned: Cents,
	available: Cents,
	activity: Cents,
	/** Yearly and by-a-date: spent from the category since `cycleStart` (positive). */
	spentInCycle = 0
): TargetStatus {
	if (savesUp(t)) {
		const due =
			t.kind === 'yearly'
				? nextYearly(t.monthOfYear!, month)
				: t.kind === 'by_date'
					? t.dueDate!.slice(0, 7)
					: nextEvery(t.firstDue!, t.everyMonths!, month);
		const dueOn =
			t.kind === 'by_date'
				? t.dueDate
				: t.kind === 'monthly'
					? dayIn(due, Number(t.firstDue!.slice(8, 10)))
					: t.dueDay
						? dayIn(due, t.dueDay)
						: null;
		const monthsLeft = Math.max(1, monthsBetween(month, due) + 1);
		const funded = available + spentInCycle;
		// Money taken back this month (a negative Assigned) isn't owed back to it: what's
		// left is simply what it has.
		const thisMonth = Math.max(0, assigned);
		const before = funded - thisMonth;
		const perMonth = Math.max(0, Math.ceil((t.amount - before) / monthsLeft));
		return {
			...t,
			times: 1,
			perMonth,
			due,
			dueOn,
			needed: Math.max(0, perMonth - thisMonth),
			progress: Math.min(1, Math.max(0, funded) / t.amount),
			extra: Math.max(0, Math.min(available, funded - t.amount))
		};
	}
	const times =
		t.kind === 'monthly' ? 1 : datesInMonth(t.startDate!, t.kind === 'weekly' ? 7 : 14, month);
	const perMonth = t.amount * times;
	const dueOn = t.kind === 'monthly' && t.dueDay ? dayIn(month, t.dueDay) : null;
	// Still to be spent this month, by the target; anything above that is more than needed.
	const holds = Math.max(0, perMonth - Math.max(0, -activity));
	const aboveHolds = Math.max(0, available - holds);
	// Set aside another: last month's leftover is meant to stay; only this month's
	// assigning beyond the amount is extra.
	const extra =
		t.mode === 'refill' ? aboveHolds : Math.min(aboveHolds, Math.max(0, assigned - perMonth));
	if (t.mode === 'refill') {
		// Last month's leftover counts towards it.
		const carried = available - assigned - activity;
		const has = carried + assigned;
		return {
			...t,
			times,
			perMonth,
			due: null,
			dueOn,
			needed: Math.max(0, perMonth - has),
			progress: perMonth ? Math.min(1, Math.max(0, has) / perMonth) : 1,
			extra
		};
	}
	return {
		...t,
		times,
		perMonth,
		due: null,
		dueOn,
		needed: Math.max(0, perMonth - assigned),
		progress: perMonth ? Math.min(1, Math.max(0, assigned) / perMonth) : 1,
		extra
	};
}

export function loadTargets(db: DB): Map<number, TargetInput> {
	return new Map(
		(
			db.prepare('SELECT * FROM category_targets').all() as {
				category_id: number;
				kind: TargetKind;
				amount: number;
				mode: TargetInput['mode'];
				start_date: string | null;
				due_date: string | null;
				month_of_year: number | null;
				due_day: number | null;
				every_months: number | null;
				first_due: string | null;
			}[]
		).map((t) => [
			t.category_id,
			{
				kind: t.kind,
				amount: t.amount,
				mode: t.mode,
				startDate: t.start_date,
				dueDate: t.due_date,
				monthOfYear: t.month_of_year,
				dueDay: t.due_day,
				everyMonths: t.kind === 'monthly' && (t.every_months ?? 1) > 1 ? t.every_months : null,
				firstDue: t.kind === 'monthly' && (t.every_months ?? 1) > 1 ? t.first_due : null
			}
		])
	);
}

export function setTarget(db: DB, categoryId: number, t: TargetInput) {
	if (!(t.amount > 0)) throw new Error('A target needs an amount');
	const repeats = t.kind === 'weekly' || t.kind === 'biweekly';
	if (repeats && !/^\d{4}-\d{2}-\d{2}$/.test(t.startDate ?? ''))
		throw new Error('This target needs a date');
	if (t.kind === 'by_date' && !/^\d{4}-\d{2}-\d{2}$/.test(t.dueDate ?? ''))
		throw new Error('A by-date target needs a date');
	if (t.dueDay !== null && !(t.dueDay >= 1 && t.dueDay <= 31)) throw new Error('Bad due day');
	if (t.kind === 'yearly' && !(t.monthOfYear! >= 1 && t.monthOfYear! <= 12))
		throw new Error('A yearly target needs a month');
	const every = t.kind === 'monthly' && (t.everyMonths ?? 1) > 1 ? t.everyMonths! : null;
	if (every !== null && !(Number.isInteger(every) && every <= 12))
		throw new Error('Every 2 to 12 months');
	if (every !== null && !/^\d{4}-\d{2}-\d{2}$/.test(t.firstDue ?? ''))
		throw new Error('This target needs the next date it’s due');
	db.prepare(
		`INSERT OR REPLACE INTO category_targets
		   (category_id, kind, amount, mode, start_date, due_date, month_of_year, due_day,
		    every_months, first_due)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
	).run(
		categoryId,
		t.kind,
		t.amount,
		savesUp(t) ? 'set_aside' : t.mode,
		repeats ? t.startDate : null,
		t.kind === 'by_date' ? t.dueDate : null,
		t.kind === 'yearly' ? t.monthOfYear : null,
		(t.kind === 'monthly' && every === null) || t.kind === 'yearly' ? t.dueDay : null,
		every,
		every !== null ? t.firstDue : null
	);
}

export function clearTarget(db: DB, categoryId: number) {
	db.prepare('DELETE FROM category_targets WHERE category_id = ?').run(categoryId);
}

/**
 * Where a yearly target's current round began: the day after it was last due. (A
 * by-a-date target has no earlier round; the caller uses the budget's start.)
 */
export function cycleStart(t: TargetInput, month: Month): string | null {
	if (t.kind === 'monthly' && (t.everyMonths ?? 1) > 1) {
		// The day after it was last due (counting back from the date given, if need be).
		const due = nextEvery(t.firstDue!, t.everyMonths!, month);
		const day = Number(t.firstDue!.slice(8, 10));
		const previous = addMonthsTo(due, -t.everyMonths!);
		const d = new Date(Date.parse(`${dayIn(previous, day)}T00:00:00Z`) + DAY);
		return d.toISOString().slice(0, 10);
	}
	if (t.kind !== 'yearly') return null;
	const due = nextYearly(t.monthOfYear!, month);
	const [y, m] = due.split('-').map(Number);
	const previous = `${y - 1}-${String(m).padStart(2, '0')}` as Month;
	if (!t.dueDay) return `${addMonth(previous)}-01`;
	const d = new Date(Date.parse(`${dayIn(previous, t.dueDay)}T00:00:00Z`) + DAY);
	return d.toISOString().slice(0, 10);
}

const addMonth = (month: Month): Month => {
	const [y, m] = month.split('-').map(Number);
	return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};
