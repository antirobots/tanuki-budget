import { getDb } from '#lib/server/db/client.ts';
import { ageOfMoney } from '#lib/server/insights.ts';
import type { PageServerLoad } from './$types';

/** Months back from today (the same choices as the other Insights tabs); 0: all of it. */
const RANGES = { '3m': 3, '6m': 6, ytd: -1, '1y': 12, '3y': 36, all: 0 } as const;

export const load: PageServerLoad = async ({ url, parent }) => {
	const { today } = await parent();
	const asked = url.searchParams.get('range');
	const range = (asked && asked in RANGES ? asked : '1y') as keyof typeof RANGES;
	const all = ageOfMoney(getDb(), today);
	const months = RANGES[range];
	let from = '';
	if (months === -1) from = `${today.slice(0, 4)}-01-01`;
	else if (months) {
		const d = new Date(`${today}T00:00:00Z`);
		d.setUTCMonth(d.getUTCMonth() - months);
		from = d.toISOString().slice(0, 10);
	}
	const points = all.filter((p) => p.date >= from);
	const current = all.at(-1) ?? null;
	// About a month ago, for "since".
	const monthAgo = new Date(Date.parse(today) - 30 * 86_400_000).toISOString().slice(0, 10);
	const then = [...all].reverse().find((p) => p.date <= monthAgo) ?? null;
	return { range, points, current, then };
};
