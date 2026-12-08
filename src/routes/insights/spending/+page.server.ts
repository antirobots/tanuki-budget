import { getDb } from '#lib/server/db/client.ts';
import {
	monthsIn,
	pickOf,
	rangeBefore,
	spending,
	topPayees,
	transactionsFor,
	type SpendCell
} from '#lib/server/insights.ts';
import { periodOf } from '#lib/period.ts';
import type { PageServerLoad } from './$types';

export interface Slice {
	/** 'c:12' a category, 'g:3' a group, 'u' uncategorised. */
	key: string;
	name: string;
	icon: string | null;
	amount: number;
	/** The same, the period before. */
	before: number;
	count: number;
}

const keyOf = (c: SpendCell, by: 'category' | 'group') =>
	c.categoryId === null ? 'u' : by === 'group' ? `g:${c.groupId}` : `c:${c.categoryId}`;

function slices(now: SpendCell[], before: SpendCell[], by: 'category' | 'group'): Slice[] {
	const map = new Map<string, Slice>();
	const at = (c: SpendCell) => {
		const key = keyOf(c, by);
		let s = map.get(key);
		if (!s) {
			s = {
				key,
				name: by === 'group' ? c.group : c.category,
				icon: by === 'group' ? c.groupIcon : c.categoryIcon,
				amount: 0,
				before: 0,
				count: 0
			};
			map.set(key, s);
		}
		return s;
	};
	for (const c of now) {
		const s = at(c);
		s.amount += c.amount;
		s.count += c.count;
	}
	for (const c of before) at(c).before += c.amount;
	return [...map.values()]
		.filter((s) => s.amount !== 0 || s.before !== 0)
		.sort((a, b) => b.amount - a.amount);
}

export const load: PageServerLoad = async ({ url, parent }) => {
	const { today, firstMonth } = await parent();
	const db = getDb();
	const period = periodOf(url, today, firstMonth, '1m');
	const by = url.searchParams.get('by') === 'group' ? 'group' : 'category';
	const range = { from: period.from, to: period.to };
	const before = rangeBefore(range);
	const list = slices(spending(db, range), spending(db, before), by);
	const total = list.reduce((s, x) => s + x.amount, 0);
	const totalBefore = list.reduce((s, x) => s + x.before, 0);

	// Days in the period (up to today in the current month), for the daily average.
	const DAY = 86_400_000;
	const [ty, tm] = period.to.split('-').map(Number);
	const endMs = period.to === today.slice(0, 7) ? Date.parse(today) + DAY : Date.UTC(ty, tm, 1);
	const days = Math.max(1, Math.round((endMs - Date.parse(`${period.from}-01`)) / DAY));

	const all = transactionsFor(db, range, { kind: 'all' }, 10_000);
	const largest = all.reduce<(typeof all)[number] | null>(
		(m, t) => (!m || t.amount > m.amount ? t : m),
		null
	);
	const show = url.searchParams.get('show');
	const pick = pickOf(show);
	return {
		period,
		by,
		slices: list,
		total,
		totalBefore,
		months: monthsIn(range).length,
		days,
		payees: topPayees(db, range, 3),
		largest,
		show,
		picked: pick ? transactionsFor(db, range, pick) : null
	};
};
