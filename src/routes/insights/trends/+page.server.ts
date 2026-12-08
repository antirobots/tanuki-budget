import { getDb } from '#lib/server/db/client.ts';
import {
	monthsIn,
	pickOf,
	rangeBefore,
	spending,
	transactionsFor,
	type SpendCell
} from '#lib/server/insights.ts';
import { periodOf } from '#lib/period.ts';
import type { PageServerLoad } from './$types';

/** Up to this many series get a colour; the rest are added up as "Other". */
const SLOTS = 6;

export const load: PageServerLoad = async ({ url, parent }) => {
	const { today, firstMonth } = await parent();
	const db = getDb();
	const period = periodOf(url, today, firstMonth, '12m');
	const range = { from: period.from, to: period.to };
	const months = monthsIn(range);
	const cells = spending(db, range);

	// What to compare: everything by group, one group by category, or one category.
	const focus = url.searchParams.get('focus') ?? '';
	const [fk, fid] = focus.split(':');
	const inFocus = (c: SpendCell) =>
		fk === 'g' ? c.groupId === Number(fid) : fk === 'c' ? c.categoryId === Number(fid) : true;
	const keyOf = (c: SpendCell) =>
		c.categoryId === null ? 'u' : fk ? `c:${c.categoryId}` : `g:${c.groupId}`;
	const nameOf = (c: SpendCell) => (fk ? c.category : c.group);

	const byKey = new Map<string, { key: string; name: string; values: number[]; total: number }>();
	for (const c of cells.filter(inFocus)) {
		const key = keyOf(c);
		let s = byKey.get(key);
		if (!s) byKey.set(key, (s = { key, name: nameOf(c), values: months.map(() => 0), total: 0 }));
		s.values[months.indexOf(c.month)] += c.amount;
		s.total += c.amount;
	}
	const ranked = [...byKey.values()].sort((a, b) => b.total - a.total);
	const series = ranked.slice(0, SLOTS);
	if (ranked.length > SLOTS) {
		const rest = ranked.slice(SLOTS);
		series.push({
			key: 'other',
			name: `${rest.length} more`,
			values: months.map((_, i) => rest.reduce((s, r) => s + r.values[i], 0)),
			total: rest.reduce((s, r) => s + r.total, 0)
		});
	}
	const totals = months.map((_, i) => ranked.reduce((s, r) => s + r.values[i], 0));
	const total = totals.reduce((s, t) => s + t, 0);

	// The period before, for "average month" then and now.
	const beforeCells = spending(db, rangeBefore(range)).filter(inFocus);
	const beforeTotal = beforeCells.reduce((s, c) => s + c.amount, 0);
	const beforeByKey = new Map<string, number>();
	for (const c of beforeCells)
		beforeByKey.set(keyOf(c), (beforeByKey.get(keyOf(c)) ?? 0) + c.amount);
	const rise = ranked
		.map((r) => ({ name: r.name, key: r.key, change: r.total - (beforeByKey.get(r.key) ?? 0) }))
		.sort((a, b) => b.change - a.change)[0];

	// Choices for "Compare": groups, then categories, that had spending.
	const groups = new Map<number, string>();
	const categories = new Map<number, string>();
	for (const c of cells) {
		if (c.groupId !== null) groups.set(c.groupId, c.group);
		if (c.categoryId !== null) categories.set(c.categoryId, c.category);
	}
	const sortByName = (m: Map<number, string>) =>
		[...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));

	// Clicked: one part of one month's bar.
	const show = url.searchParams.get('show');
	const month = url.searchParams.get('m');
	const pick = pickOf(show === 'other' ? null : show);
	const picked =
		pick && month && months.includes(month)
			? transactionsFor(db, { from: month, to: month }, pick)
			: null;

	return {
		period,
		months,
		series: series.map(({ key, name, values }) => ({ key, name, values })),
		totals,
		total,
		average: Math.round(total / months.length),
		averageBefore: Math.round(beforeTotal / months.length),
		rise: rise && rise.change > 0 ? rise : null,
		focus,
		groups: sortByName(groups),
		categories: sortByName(categories),
		show,
		month,
		picked,
		pickedName: series.find((s) => s.key === show)?.name ?? null
	};
};
