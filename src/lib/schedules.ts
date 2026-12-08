/** How often a scheduled transaction repeats. Safe for the browser (no server code). */

export type Unit = 'once' | 'week' | 'month' | 'year';

/** The choices offered: [every, unit, words]. */
export const REPEATS: [number, Unit, string][] = [
	[1, 'once', 'Once'],
	[1, 'week', 'Every week'],
	[2, 'week', 'Every 2 weeks'],
	[1, 'month', 'Every month'],
	[2, 'month', 'Every 2 months'],
	[3, 'month', 'Every 3 months'],
	[6, 'month', 'Every 6 months'],
	[1, 'year', 'Every year']
];

export function repeatWords(every: number, unit: Unit): string {
	const known = REPEATS.find(([e, u]) => e === every && u === unit);
	return known ? known[2] : `Every ${every} ${unit}s`;
}

const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The date after `date`: `every` weeks, months or years on. Months and years keep to `day`
 * of the month where the month has it (the 31st becomes the 30th in April, and the 31st
 * again in May).
 */
export function nextDate(date: string, every: number, unit: Unit, day: number | null): string {
	const [y, m, d] = date.split('-').map(Number);
	if (unit === 'week') return iso(new Date(Date.UTC(y, m - 1, d + 7 * every)));
	const months = unit === 'year' ? 12 * every : every;
	const total = y * 12 + (m - 1) + months;
	const ny = Math.floor(total / 12);
	const nm = (total % 12) + 1;
	const want = day ?? d;
	return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(want, daysIn(ny, nm))).padStart(2, '0')}`;
}
