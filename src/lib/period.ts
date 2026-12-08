/**
 * The period an Insights page shows, from its address: ?period=3m&to=2026-12. Safe for the
 * browser. Months are 'YYYY-MM', both ends included.
 */
export const PERIODS = [
	['1m', '1 month'],
	['3m', '3 months'],
	['6m', '6 months'],
	['ytd', 'YTD'],
	['12m', '1 year'],
	['year', 'Calendar year'],
	['all', 'All']
] as const;
/** What's read from an address (page.url's is read-only). */
type URLSearchParamsLike = { get(name: string): string | null; toString(): string };

export type PeriodKey = (typeof PERIODS)[number][0];

export function addMonths(month: string, n: number): string {
	const [y, m] = month.split('-').map(Number);
	const i = y * 12 + (m - 1) + n;
	return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

const NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Dec 2026", or "Dec" when `short`. */
export function monthName(month: string, short = false): string {
	const [y, m] = month.split('-').map(Number);
	return short ? NAMES[m - 1] : `${NAMES[m - 1]} ${y}`;
}

export interface Period {
	key: PeriodKey;
	from: string;
	to: string;
	/** "Dec 2026", "Oct – Dec 2026", "2025". */
	label: string;
	/** Addresses for the period before and after (null: nothing later than this month). */
	prev: string | null;
	next: string | null;
}

/**
 * Read the period from the address. `first` is the first month with any data (for "All
 * time"); `fallback` is the page's usual period.
 */
export function periodOf(
	url: { searchParams: URLSearchParamsLike },
	today: string,
	first: string,
	fallback: PeriodKey
): Period {
	const now = today.slice(0, 7);
	const asked = url.searchParams.get('period');
	const key = (PERIODS.find(([k]) => k === asked)?.[0] ?? fallback) as PeriodKey;
	const toParam = url.searchParams.get('to');
	let to = toParam && /^\d{4}-\d{2}$/.test(toParam) && toParam <= now ? toParam : now;
	let from: string;
	let step: number;
	if (key === 'ytd') {
		from = `${to.slice(0, 4)}-01`;
		step = 12;
	} else if (key === 'year') {
		// A whole calendar year: the one `to` is in, or last year while this one isn't over.
		if (!toParam) to = `${Number(now.slice(0, 4)) - 1}-12`;
		to = `${to.slice(0, 4)}-12`;
		from = `${to.slice(0, 4)}-01`;
		step = 12;
	} else if (key === 'all') {
		from = first < to ? first : to;
		step = 0;
	} else {
		step = Number(key.replace('m', ''));
		from = addMonths(to, 1 - step);
	}
	const link = (t: string) => {
		const q = new URLSearchParams(url.searchParams.toString());
		q.set('period', key);
		q.set('to', t);
		q.delete('show');
		return `?${q}`;
	};
	const sameYear = from.slice(0, 4) === to.slice(0, 4);
	const label =
		key === 'year'
			? to.slice(0, 4)
			: from === to
				? monthName(to)
				: `${sameYear ? monthName(from, true) : monthName(from)} – ${monthName(to)}`;
	const earlier = addMonths(to, -step);
	const later = addMonths(to, step);
	return {
		key,
		from,
		to: to > now ? now : to,
		label,
		prev: step && earlier >= first ? link(earlier) : null,
		next: step && to < now ? link(later > now ? now : later) : null
	};
}

/** The address with one setting changed (and what was picked cleared). */
export function withParam(
	url: { searchParams: URLSearchParamsLike },
	name: string,
	value: string | null
): string {
	const q = new URLSearchParams(url.searchParams.toString());
	if (value === null) q.delete(name);
	else q.set(name, value);
	if (name !== 'show') {
		q.delete('show');
		q.delete('m');
	}
	return `?${q}`;
}
