/**
 * Insights (2026-12-06): what the charts are drawn from. Spending is your part of every
 * transaction in a budget account, by category, as the budget's Activity counts it (on a
 * shared card or pot, your share only). Card payments, moving money to a pot and Ready to
 * Assign aren't spending. Income is what went to Ready to Assign.
 */
import type { Cents } from '../money.ts';
import { addMonths, type Month } from './budget/budget.ts';
import type { DB } from './db/index.ts';

export { addMonths, type Month };

/** Months from `from` to `to`, both included. */
export interface Range {
	from: Month;
	to: Month;
}

export function monthsIn(r: Range): Month[] {
	const out: Month[] = [];
	for (let m = r.from; m <= r.to; m = addMonths(m, 1)) out.push(m);
	return out;
}

/** The same number of months just before. */
export function rangeBefore(r: Range): Range {
	const n = monthsIn(r).length;
	return { from: addMonths(r.from, -n), to: addMonths(r.from, -1) };
}

const bounds = (r: Range) => [`${r.from}-01`, `${addMonths(r.to, 1)}-01`] as const;

/** Spending lines: budget accounts, a regular category or none. */
const SPENDING = `FROM transaction_lines l
	JOIN transactions t ON t.id = l.transaction_id
	JOIN accounts a ON a.id = t.account_id AND a.on_budget = 1
	LEFT JOIN categories c ON c.id = l.category_id
	LEFT JOIN category_groups g ON g.id = c.group_id
	WHERE (c.kind = 'regular' OR (l.category_id IS NULL AND t.kind = 'regular'))
	  AND t.date >= ? AND t.date < ?`;

export interface SpendCell {
	month: Month;
	categoryId: number | null;
	category: string;
	categoryIcon: string | null;
	groupId: number | null;
	group: string;
	groupIcon: string | null;
	/** Spent (refunds taken off): positive. */
	amount: Cents;
	count: number;
}

/** Spending per category per month. Uncategorised spending has no category or group. */
export function spending(db: DB, r: Range): SpendCell[] {
	return (
		db
			.prepare(
				`SELECT substr(t.date, 1, 7) AS month, l.category_id AS categoryId,
				        COALESCE(c.name, 'Uncategorised') AS category, c.icon AS categoryIcon,
				        g.id AS groupId, COALESCE(g.name, 'Uncategorised') AS "group", g.icon AS groupIcon,
				        -SUM(l.amount) AS amount, COUNT(DISTINCT t.id) AS count
				 ${SPENDING}
				 GROUP BY month, l.category_id`
			)
			.all(...bounds(r)) as SpendCell[]
	).filter((c) => c.amount !== 0);
}

export interface IncomeCell {
	month: Month;
	payee: string;
	amount: Cents;
}

/** Money to Ready to Assign per payee per month (budget accounts). */
export function income(db: DB, r: Range): IncomeCell[] {
	return db
		.prepare(
			`SELECT substr(t.date, 1, 7) AS month, COALESCE(NULLIF(t.payee, ''), 'No payee') AS payee,
			        SUM(l.amount) AS amount
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 JOIN accounts a ON a.id = t.account_id AND a.on_budget = 1
			 JOIN categories c ON c.id = l.category_id AND c.kind = 'ready_to_assign'
			 WHERE t.kind <> 'opening' AND t.date >= ? AND t.date < ?
			 GROUP BY month, payee
			 HAVING SUM(l.amount) <> 0`
		)
		.all(...bounds(r)) as IncomeCell[];
}

export interface PayeeStat {
	payee: string;
	count: number;
	amount: Cents;
}

/** The payees spent at most often in a range. */
export function topPayees(db: DB, r: Range, limit = 5): PayeeStat[] {
	return db
		.prepare(
			`SELECT t.payee, COUNT(DISTINCT t.id) AS count, -SUM(l.amount) AS amount
			 ${SPENDING} AND t.payee <> ''
			 GROUP BY t.payee ORDER BY count DESC, amount DESC LIMIT ?`
		)
		.all(...bounds(r), limit) as PayeeStat[];
}

export interface Outflow {
	transactionId: number;
	date: string;
	payee: string;
	accountName: string;
	/** Your part, spent: positive. */
	amount: Cents;
	category: string;
}

/** What's behind a slice, bar or cell: one category, a group, uncategorised, or all. */
export type Pick =
	| { kind: 'category'; id: number }
	| { kind: 'group'; id: number }
	| { kind: 'uncategorised' }
	| { kind: 'all' }
	| { kind: 'income'; payee: string };

/** A pick as written in the address: 'c:12', 'g:3', 'u' (uncategorised) or 'all'. */
export function pickOf(show: string | null): Pick | null {
	if (!show) return null;
	if (show === 'u') return { kind: 'uncategorised' };
	if (show === 'all') return { kind: 'all' };
	if (show.startsWith('i:')) return { kind: 'income', payee: show.slice(2) };
	const [k, id] = show.split(':');
	if (k === 'c' && Number(id)) return { kind: 'category', id: Number(id) };
	if (k === 'g' && Number(id)) return { kind: 'group', id: Number(id) };
	return null;
}

/** The transactions behind a pick, newest first (at most `limit`). */
export function transactionsFor(db: DB, r: Range, pick: Pick, limit = 200): Outflow[] {
	if (pick.kind === 'income')
		return db
			.prepare(
				`SELECT t.id AS transactionId, t.date, t.payee, a.name AS accountName,
				        SUM(l.amount) AS amount, 'Ready to Assign' AS category
				 FROM transaction_lines l
				 JOIN transactions t ON t.id = l.transaction_id
				 JOIN accounts a ON a.id = t.account_id AND a.on_budget = 1
				 JOIN categories c ON c.id = l.category_id AND c.kind = 'ready_to_assign'
				 WHERE t.kind <> 'opening' AND t.date >= ? AND t.date < ?
				   AND COALESCE(NULLIF(t.payee, ''), 'No payee') = ?
				 GROUP BY t.id ORDER BY t.date DESC, t.id DESC LIMIT ?`
			)
			.all(...bounds(r), pick.payee, limit) as Outflow[];
	const [where, args]: [string, unknown[]] =
		pick.kind === 'category'
			? ['AND l.category_id = ?', [pick.id]]
			: pick.kind === 'group'
				? ['AND c.group_id = ?', [pick.id]]
				: pick.kind === 'uncategorised'
					? ['AND l.category_id IS NULL', []]
					: ['', []];
	return (
		db
			.prepare(
				`SELECT t.id AS transactionId, t.date, t.payee, a.name AS accountName,
				        -SUM(l.amount) AS amount,
				        COALESCE(GROUP_CONCAT(DISTINCT c.name), 'Uncategorised') AS category
				 ${SPENDING} ${where}
				 GROUP BY t.id ORDER BY t.date DESC, t.id DESC LIMIT ?`
			)
			.all(...bounds(r), ...args, limit) as Outflow[]
	)
		.filter((o) => o.amount !== 0)
		.map((o) => ({ ...o, category: o.category.replace(/,(?! )/g, ', ') }));
}

export interface AgePoint {
	date: string;
	days: number;
}

/**
 * Age of money, as YNAB counts it: each dollar spent is taken from the oldest money that
 * came in (to Ready to Assign, starting balances included). A day's age is the average
 * age of the money in its last 10 outflows. Returns one point per day that had spending.
 */
export function ageOfMoney(db: DB, through: string): AgePoint[] {
	const events = db
		.prepare(
			`SELECT t.date, l.amount, c.kind
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 JOIN accounts a ON a.id = t.account_id AND a.on_budget = 1
			 LEFT JOIN categories c ON c.id = l.category_id
			 WHERE t.date <= ?
			   AND ((c.kind = 'ready_to_assign' AND l.amount > 0)
			     OR ((c.kind = 'regular' OR (l.category_id IS NULL AND t.kind = 'regular')) AND l.amount < 0))
			 ORDER BY t.date, c.kind = 'ready_to_assign' DESC, t.id`
		)
		.all(through) as { date: string; amount: number; kind: string | null }[];
	const day = (d: string) => Date.parse(d) / 86_400_000;
	const money: { date: string; left: number }[] = [];
	let head = 0;
	const ages: number[] = [];
	const points: AgePoint[] = [];
	for (const e of events) {
		if (e.kind === 'ready_to_assign') {
			money.push({ date: e.date, left: e.amount });
			continue;
		}
		let need = -e.amount;
		let weighted = 0;
		let taken = 0;
		while (need > 0 && head < money.length) {
			const m = money[head];
			const take = Math.min(need, m.left);
			weighted += take * (day(e.date) - day(m.date));
			taken += take;
			m.left -= take;
			need -= take;
			if (m.left === 0) head++;
		}
		if (!taken) continue; // spent more than ever came in: no age to give
		ages.push(weighted / taken);
		if (ages.length > 10) ages.shift();
		const days = Math.round(ages.reduce((s, a) => s + a, 0) / ages.length);
		if (points.at(-1)?.date === e.date) points[points.length - 1].days = days;
		else points.push({ date: e.date, days });
	}
	return points;
}

/** The first month with any transactions (this one if there are none): where "All time" starts. */
export function firstMonth(db: DB, today: string): Month {
	const first = db.prepare('SELECT MIN(date) FROM transactions').pluck().get() as string | null;
	return (first ?? today).slice(0, 7);
}
