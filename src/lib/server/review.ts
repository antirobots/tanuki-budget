/** Month in review: whether the budget held for a finished month, and where the money went. */
import type { DB } from './db/index.ts';
import type { Cents } from '../money.ts';
import { addMonths, budgetStart, monthBudget, monthOf, type Month } from './budget/budget.ts';
import { spendingPace } from './pace.ts';
import { spending, transactionsFor, type Outflow } from './insights.ts';
import { tagTotals, type TagTotal } from './tags.ts';

/** A group or category, keyed as Insights picks are: 'g:3', 'c:12'. */
export interface ReviewLine {
	key: string;
	name: string;
	amount: Cents;
}
/** A category that spent more than was assigned to it; `amount` is by how much. */
export interface OverLine extends ReviewLine {
	assigned: Cents;
	spent: Cents;
	/** It also ended the month overspent, carried into the next. */
	belowZero: boolean;
}
/** A change from the month before; `amount` is now less before (signed). */
export interface ChangeLine extends ReviewLine {
	before: Cents;
}

export interface Review {
	month: Month;
	/** Spent in spending categories, refunds taken off. */
	spent: Cents;
	assigned: Cents;
	/** Spending pace's final figure, when everyday groups are set. */
	everyday: { spent: Cents; budget: Cents } | null;
	over: OverLine[];
	groups: ReviewLine[];
	top: ReviewLine[];
	changes: ChangeLine[];
	largest: Outflow[];
	/** Spending without a category yet (outside the budget). */
	uncategorised: Cents;
	/** Tags used this month, with money in and out (every account, your part). */
	tags: TagTotal[];
}

const SHOWN = 5;

/** The month before today's: the latest one that can be reviewed. */
export function lastFinished(today: string): Month {
	return addMonths(monthOf(today), -1);
}

/** The spending categories' figures for a month, from the budget. */
function categories(db: DB, month: Month, today: string) {
	return monthBudget(db, month, today).groups.flatMap((g) =>
		g.categories
			.filter((c) => c.kind === 'regular')
			.map((c) => ({ ...c, groupId: g.id, groupName: g.name, spent: -c.activity || 0 }))
	);
}

/** The review of a finished month; null for a month not over yet or before the budget. */
export function monthReview(db: DB, month: Month, today: string): Review | null {
	const start = budgetStart(db);
	if (!start || month < start || month >= monthOf(today)) return null;

	const cats = categories(db, month, today);
	const prevMonth = addMonths(month, -1);
	const before =
		prevMonth >= start
			? new Map(categories(db, prevMonth, today).map((c) => [c.id, c.spent]))
			: null;

	const groups = new Map<number, ReviewLine>();
	for (const c of cats) {
		const g = groups.get(c.groupId) ?? { key: `g:${c.groupId}`, name: c.groupName, amount: 0 };
		g.amount += c.spent;
		groups.set(c.groupId, g);
	}

	const changes: ChangeLine[] = before
		? cats
				.map((c) => {
					const was = before.get(c.id) ?? 0;
					return { key: `c:${c.id}`, name: c.name, amount: c.spent - was, before: was };
				})
				.filter((c) => c.amount !== 0)
				.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
				.slice(0, SHOWN)
		: [];

	const range = { from: month, to: month };
	const pace = spendingPace(db, month, today);

	return {
		month,
		spent: cats.reduce((s, c) => s + c.spent, 0),
		assigned: cats.reduce((s, c) => s + c.assigned, 0),
		everyday: pace && pace.budget !== null ? { spent: pace.spent, budget: pace.budget } : null,
		over: cats
			.filter((c) => c.spent > c.assigned && c.spent > 0)
			.map((c) => ({
				key: `c:${c.id}`,
				name: c.name,
				amount: c.spent - c.assigned,
				assigned: c.assigned,
				spent: c.spent,
				belowZero: c.available < 0
			}))
			.sort((a, b) => b.amount - a.amount),
		groups: [...groups.values()].filter((g) => g.amount !== 0).sort((a, b) => b.amount - a.amount),
		top: cats
			.filter((c) => c.spent > 0)
			.sort((a, b) => b.spent - a.spent)
			.slice(0, SHOWN)
			.map((c) => ({ key: `c:${c.id}`, name: c.name, amount: c.spent })),
		changes,
		largest: transactionsFor(db, range, { kind: 'all' }, 100_000)
			.filter((t) => t.amount > 0)
			.sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date))
			.slice(0, SHOWN),
		uncategorised: spending(db, range)
			.filter((c) => c.categoryId === null)
			.reduce((s, c) => s + c.amount, 0),
		tags: tagTotals(db, { from: `${month}-01`, to: `${addMonths(month, 1)}-01` })
	};
}

const MONTH_NAMES = [
	'January',
	'February',
	'March',
	'April',
	'May',
	'June',
	'July',
	'August',
	'September',
	'October',
	'November',
	'December'
];

/** The Inbox note for the month just finished, until its review is opened or dismissed. */
export function reviewNote(db: DB, today: string): { month: Month; text: string } | null {
	const month = lastFinished(today);
	const start = budgetStart(db);
	if (!start || month < start) return null;
	if (db.prepare('SELECT 1 FROM review_seen WHERE month = ?').get(month)) return null;
	return { month, text: `${MONTH_NAMES[Number(month.slice(5)) - 1]} in review is ready` };
}

/** The month's review was opened, or its note dismissed. Not an undo step. */
export function markReviewSeen(db: DB, month: Month, now = new Date()) {
	db.prepare('INSERT OR IGNORE INTO review_seen (month, seen_at) VALUES (?, ?)').run(
		month,
		now.toISOString()
	);
}
