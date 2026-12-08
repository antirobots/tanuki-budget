import { getDb } from '#lib/server/db/client.ts';
import {
	income,
	monthsIn,
	pickOf,
	rangeBefore,
	spending,
	transactionsFor
} from '#lib/server/insights.ts';
import { periodOf } from '#lib/period.ts';
import type { PageServerLoad } from './$types';

interface Row {
	key: string;
	name: string;
	icon: string | null;
	values: number[];
	total: number;
}

export const load: PageServerLoad = async ({ url, parent }) => {
	const { today, firstMonth } = await parent();
	const db = getDb();
	const period = periodOf(url, today, firstMonth, '6m');
	const range = { from: period.from, to: period.to };
	const months = monthsIn(range);
	const col = (m: string) => months.indexOf(m);
	const blank = () => months.map(() => 0);

	// Income, by payee.
	const incomeRows = new Map<string, Row>();
	for (const c of income(db, range)) {
		let r = incomeRows.get(c.payee);
		if (!r)
			incomeRows.set(
				c.payee,
				(r = { key: `i:${c.payee}`, name: c.payee, icon: null, values: blank(), total: 0 })
			);
		r.values[col(c.month)] += c.amount;
		r.total += c.amount;
	}

	// Spending, by group and category (in the budget's order).
	const order = new Map(
		(
			db
				.prepare(
					`SELECT c.id, g.sort * 10000 + c.sort AS pos FROM categories c
					 JOIN category_groups g ON g.id = c.group_id`
				)
				.all() as { id: number; pos: number }[]
		).map((r) => [r.id, r.pos])
	);
	const groups = new Map<string, Row & { categories: Row[]; pos: number }>();
	for (const c of spending(db, range)) {
		const gk = c.groupId === null ? 'u' : `g:${c.groupId}`;
		let g = groups.get(gk);
		if (!g)
			groups.set(
				gk,
				(g = {
					key: gk,
					name: c.group,
					icon: c.groupIcon,
					values: blank(),
					total: 0,
					categories: [],
					pos: c.categoryId === null ? Infinity : (order.get(c.categoryId) ?? 0)
				})
			);
		const ck = c.categoryId === null ? 'u' : `c:${c.categoryId}`;
		let cat = g.categories.find((x) => x.key === ck);
		if (!cat)
			g.categories.push(
				(cat = { key: ck, name: c.category, icon: c.categoryIcon, values: blank(), total: 0 })
			);
		cat.values[col(c.month)] += c.amount;
		cat.total += c.amount;
		g.values[col(c.month)] += c.amount;
		g.total += c.amount;
		if (c.categoryId !== null) g.pos = Math.min(g.pos, order.get(c.categoryId) ?? 0);
	}
	for (const g of groups.values())
		g.categories.sort(
			(a, b) =>
				(order.get(Number(a.key.slice(2))) ?? Infinity) -
				(order.get(Number(b.key.slice(2))) ?? Infinity)
		);

	const sum = (rows: Row[]) => months.map((_, i) => rows.reduce((s, r) => s + r.values[i], 0));
	const incomeList = [...incomeRows.values()].sort((a, b) => b.total - a.total);
	const groupList = [...groups.values()].sort((a, b) => a.pos - b.pos);
	const incomeTotals = sum(incomeList);
	const expenseTotals = sum(groupList);

	// The period before, for comparison.
	const before = rangeBefore(range);
	const incomeBefore = income(db, before).reduce((s, c) => s + c.amount, 0);
	const spentBefore = spending(db, before).reduce((s, c) => s + c.amount, 0);

	// Clicked: one cell.
	const show = url.searchParams.get('show');
	const month = url.searchParams.get('m');
	const pick = pickOf(show);
	const cellRange =
		month && months.includes(month) ? { from: month, to: month } : month === 'all' ? range : null;
	const picked = pick && cellRange ? transactionsFor(db, cellRange, pick) : null;
	const pickedName = show?.startsWith('i:')
		? show.slice(2)
		: (groupList.flatMap((g) => [g, ...g.categories]).find((r) => r.key === show)?.name ?? null);

	return {
		period,
		months,
		incomeRows: incomeList,
		groups: groupList.map(({ pos: _pos, ...g }) => g),
		incomeTotals,
		expenseTotals,
		incomeBefore,
		spentBefore,
		show,
		month,
		picked,
		pickedName,
		pickedIncome: pick?.kind === 'income'
	};
};
