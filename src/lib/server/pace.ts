/**
 * Spending pace (DESIGN.md "Spending pace"): is everyday spending on track this month?
 *
 * Everyday spending is your part of spending in the categories of the groups you mark as
 * everyday, counted as the budget's Activity counts it (budget accounts, regular
 * categories, refunds taken off, pending included). It's compared, day by day, with what's
 * assigned to those categories spread evenly over the month, and faintly with what had been
 * spent by the same day in the last 3 months.
 */
import type { Cents } from '../money.ts';
import { addMonths, budgetStart, monthOf, type Month } from './budget/budget.ts';
import type { DB } from './db/index.ts';

export const EVERYDAY_SETTING = 'everyday_groups';
/** How many months before make up "usual". */
const USUAL_MONTHS = 3;

/** The groups marked everyday that still exist and aren't hidden (Settings lists only those). */
export function everydayGroups(db: DB): number[] {
	const raw = db
		.prepare('SELECT value FROM settings WHERE key = ?')
		.pluck()
		.get(EVERYDAY_SETTING) as string | undefined;
	if (!raw) return [];
	let ids: unknown;
	try {
		ids = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(ids)) return [];
	return existing(
		db,
		ids.filter((i): i is number => Number.isInteger(i))
	);
}

function existing(db: DB, ids: number[]): number[] {
	const found = new Set(
		db.prepare('SELECT id FROM category_groups WHERE hidden = 0').pluck().all() as number[]
	);
	return [...new Set(ids)].filter((i) => found.has(i));
}

/** Mark which groups are everyday spending. None turns Spending pace off. */
export function setEverydayGroups(db: DB, ids: number[]) {
	const keep = existing(db, ids);
	if (!keep.length) db.prepare('DELETE FROM settings WHERE key = ?').run(EVERYDAY_SETTING);
	else
		db.prepare(
			`INSERT INTO settings (key, value) VALUES (?, ?)
			 ON CONFLICT(key) DO UPDATE SET value = excluded.value`
		).run(EVERYDAY_SETTING, JSON.stringify(keep));
}

export interface EverydayChoice {
	id: number;
	name: string;
	icon: string | null;
	everyday: boolean;
}

/** The groups that can be everyday: visible ones with spending categories. */
export function everydayChoices(db: DB): EverydayChoice[] {
	const marked = new Set(everydayGroups(db));
	return (
		db
			.prepare(
				`SELECT g.id, g.name, g.icon FROM category_groups g
				 WHERE g.hidden = 0
				   AND EXISTS (SELECT 1 FROM categories c WHERE c.group_id = g.id AND c.kind = 'regular')
				 ORDER BY g.sort, g.name`
			)
			.all() as { id: number; name: string; icon: string | null }[]
	).map((g) => ({ ...g, everyday: marked.has(g.id) }));
}

export interface Pace {
	month: Month;
	days: number;
	/** Days counted: today's day for this month, every day for one that's over. */
	through: number;
	/** Assigned to everyday categories this month; null before the budget started. */
	budget: Cents | null;
	/** Spent by the end of each day so far (cumulative), from day 1. */
	spentByDay: Cents[];
	/** What had usually been spent by the end of each day of the month; null without history. */
	usualByDay: Cents[] | null;
	spent: Cents;
	/** The budget spread evenly up to `through`. */
	budgetSoFar: Cents | null;
	/** Spent less budgetSoFar: positive is ahead of pace. */
	ahead: Cents | null;
	/** What's left to spend each day including today, this month only. */
	perDayLeft: Cents | null;
	/** The month is over. */
	final: boolean;
}

const daysIn = (month: Month) => {
	const [y, m] = month.split('-').map(Number);
	return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** Everyday spending each day of a month (not cumulative), index 0 = day 1. */
function dailySpending(db: DB, month: Month, groups: number[]): Cents[] {
	const days = new Array<Cents>(daysIn(month)).fill(0);
	const rows = db
		.prepare(
			`SELECT CAST(substr(t.date, 9, 2) AS INTEGER) AS day, -SUM(l.amount) AS spent
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 JOIN accounts a ON a.id = t.account_id AND a.on_budget = 1
			 JOIN categories c ON c.id = l.category_id AND c.kind = 'regular'
			 WHERE c.group_id IN (SELECT value FROM json_each(?))
			   AND t.date >= ? AND t.date < ?
			 GROUP BY day`
		)
		.all(JSON.stringify(groups), `${month}-01`, `${addMonths(month, 1)}-01`) as {
		day: number;
		spent: number;
	}[];
	for (const r of rows) days[r.day - 1] += r.spent;
	return days;
}

const cumulative = (daily: Cents[]) => {
	let sum = 0;
	return daily.map((v) => (sum += v));
};

export function spendingPace(db: DB, month: Month, today: string): Pace | null {
	const groups = everydayGroups(db);
	const thisMonth = monthOf(today);
	if (!groups.length || month > thisMonth) return null;

	const days = daysIn(month);
	const final = month < thisMonth;
	const through = final ? days : Number(today.slice(8, 10));
	const spentByDay = cumulative(dailySpending(db, month, groups)).slice(0, through);
	const spent = spentByDay.at(-1) ?? 0;

	const start = budgetStart(db);
	const budget =
		start && month >= start
			? (db
					.prepare(
						`SELECT COALESCE(SUM(b.amount), 0) FROM budget_assignments b
						 JOIN categories c ON c.id = b.category_id AND c.kind = 'regular'
						 WHERE b.month = ? AND c.group_id IN (SELECT value FROM json_each(?))`
					)
					.pluck()
					.get(month, JSON.stringify(groups)) as number)
			: null;

	// Usual: the months before this one that the history covers.
	const first = db.prepare('SELECT MIN(date) FROM transactions').pluck().get() as string | null;
	// A first month that starts part way through isn't a full month of habits.
	const firstMonth = !first
		? month
		: first.endsWith('-01')
			? monthOf(first)
			: addMonths(monthOf(first), 1);
	const before: Cents[][] = [];
	for (let i = 1; i <= USUAL_MONTHS; i++) {
		const m = addMonths(month, -i);
		if (m < firstMonth) break;
		before.push(cumulative(dailySpending(db, m, groups)));
	}
	const usualByDay = before.length
		? Array.from({ length: days }, (_, d) =>
				Math.round(before.reduce((s, c) => s + c[Math.min(d, c.length - 1)], 0) / before.length)
			)
		: null;

	const budgetSoFar = budget === null ? null : Math.round((budget * through) / days);
	return {
		month,
		days,
		through,
		budget,
		spentByDay,
		usualByDay,
		spent,
		budgetSoFar,
		ahead: budgetSoFar === null ? null : spent - budgetSoFar,
		perDayLeft:
			budget === null || final
				? null
				: budget - spent <= 0
					? 0
					: Math.round((budget - spent) / (days - through + 1)),
		final
	};
}
