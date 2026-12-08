/**
 * Auto-assign (D8, as in YNAB): fill Assigned this month for the chosen categories, or for
 * every visible spending category when none are chosen.
 *
 * - **Underfunded**: add what each target still needs this month, and enough to cover
 *   any overspending (whichever is more), as YNAB does.
 * - **Assigned last month / spent last month**: set Assigned to last month's figure.
 * - **Average assigned / average spent**: over the last 12 months that have figures,
 *   counting the imported history before the budget's start.
 * - **Overfunded**: take back what a category holds beyond what its target needs (see
 *   targets.ts, "more than needed"), to Ready to Assign.
 * - **Reset available**: set Assigned so Available comes to $0 (the rest goes back to
 *   Ready to Assign). **Reset assigned**: set Assigned to $0.
 */
import type { Cents } from '../../money.ts';
import type { DB } from '../db/index.ts';
import {
	activityByMonth,
	addMonths,
	budgetStart,
	monthBudget,
	setAssigned,
	type BudgetCategory,
	type Month
} from './budget.ts';

export const AUTO_ASSIGN = [
	'underfunded',
	'overfunded',
	'lastAssigned',
	'lastSpent',
	'avgAssigned',
	'avgSpent',
	'resetAvailable',
	'resetAssigned'
] as const;
export type AutoAssign = (typeof AUTO_ASSIGN)[number];

export interface CategoryHistory {
	lastAssigned: Cents;
	lastSpent: Cents;
	avgAssigned: Cents;
	avgSpent: Cents;
}

const MONTHS_BACK = 12;

/** Each category's assigned and spending figures for the 12 months before `month`. */
export function categoryHistory(db: DB, month: Month): Map<number, CategoryHistory> {
	const start = budgetStart(db)!;
	const months = Array.from({ length: MONTHS_BACK }, (_, i) => addMonths(month, i - MONTHS_BACK));
	const last = addMonths(month, -1);

	// Per category and month: [assigned, activity].
	const figures = new Map<number, Map<Month, [number, number]>>();
	const put = (id: number, m: Month, assigned: number, activity: number) => {
		const byMonth = figures.get(id) ?? new Map<Month, [number, number]>();
		const [a, b] = byMonth.get(m) ?? [0, 0];
		byMonth.set(m, [a + assigned, b + activity]);
		figures.set(id, byMonth);
	};
	const withFigures = new Set<Month>();

	// Before the budget's start: the imported plan.
	for (const r of db
		.prepare(
			'SELECT month, category_id, assigned, activity FROM ynab_plan_history WHERE month >= ? AND month < ?'
		)
		.all(months[0], start < month ? start : month) as {
		month: Month;
		category_id: number;
		assigned: number;
		activity: number;
	}[]) {
		put(r.category_id, r.month, r.assigned, r.activity);
		withFigures.add(r.month);
	}
	// From the start on: Tanuki's own.
	if (last >= start) {
		const from = months[0] > start ? months[0] : start;
		for (const r of db
			.prepare(
				'SELECT month, category_id, amount FROM budget_assignments WHERE month >= ? AND month <= ?'
			)
			.all(from, last) as { month: Month; category_id: number; amount: number }[])
			put(r.category_id, r.month, r.amount, 0);
		for (const [id, byMonth] of activityByMonth(db, from, last))
			for (const [m, amount] of byMonth) put(id, m, 0, amount);
		for (let m = from; m <= last; m = addMonths(m, 1)) withFigures.add(m);
	}

	const counted = months.filter((m) => withFigures.has(m));
	const average = (values: number[]) =>
		counted.length ? Math.round(values.reduce((s, v) => s + v, 0) / counted.length) : 0;
	const spent = (activity: number) => Math.max(0, -activity);

	const history = new Map<number, CategoryHistory>();
	for (const [id, byMonth] of figures) {
		const of = (m: Month) => byMonth.get(m) ?? [0, 0];
		history.set(id, {
			lastAssigned: of(last)[0],
			lastSpent: spent(of(last)[1]),
			avgAssigned: average(counted.map((m) => of(m)[0])),
			avgSpent: average(counted.map((m) => spent(of(m)[1])))
		});
	}
	return history;
}

/** What Assigned would become for one category. */
export function autoAssigned(
	option: AutoAssign,
	c: BudgetCategory,
	h: CategoryHistory | undefined
): Cents {
	switch (option) {
		case 'underfunded':
			return c.assigned + Math.max(c.target?.needed ?? 0, -c.available, 0);
		case 'overfunded':
			return c.assigned - (c.target?.extra ?? 0);
		case 'lastAssigned':
			return h?.lastAssigned ?? 0;
		case 'lastSpent':
			return h?.lastSpent ?? 0;
		case 'avgAssigned':
			return h?.avgAssigned ?? 0;
		case 'avgSpent':
			return h?.avgSpent ?? 0;
		case 'resetAvailable':
			return c.assigned - c.available;
		case 'resetAssigned':
			return 0;
	}
}

/**
 * Apply an auto-assign option this month to the given categories, or (none given) to every
 * visible spending category. Returns how many changed and by how much in total.
 */
export function autoAssign(
	db: DB,
	month: Month,
	option: AutoAssign,
	categoryIds: number[] | null
): { count: number; change: Cents } {
	return db.transaction(() => {
		const all = monthBudget(db, month).groups.flatMap((g) => g.categories);
		const chosen = categoryIds
			? all.filter((c) => categoryIds.includes(c.id))
			: all.filter((c) => !c.hidden && c.kind === 'regular');
		const history = categoryHistory(db, month);
		let count = 0;
		let change = 0;
		for (const c of chosen) {
			const next = autoAssigned(option, c, history.get(c.id));
			if (next === c.assigned) continue;
			setAssigned(db, month, c.id, next);
			count++;
			change += next - c.assigned;
		}
		return { count, change };
	})();
}
