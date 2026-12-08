/** Display helpers shared by the screens. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-11-13' → 'Nov 13' this year, 'Nov 13, 2025' otherwise. */
export function shortDate(iso: string, today: string): string {
	const [y, m, d] = iso.split('-');
	const label = `${MONTHS[Number(m) - 1]} ${Number(d)}`;
	return y === today.slice(0, 4) ? label : `${label}, ${y}`;
}

/** Today's date in the server's local time zone, as 'YYYY-MM-DD'. */
export function todayIso(now = new Date()): string {
	const p = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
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

/** '2026-11' → 'November 2026'. */
export function monthLabel(month: string): string {
	const [y, m] = month.split('-');
	return `${MONTH_NAMES[Number(m) - 1]} ${y}`;
}

/** Cents as typed in an amount box: -1234 → '12.34' (no sign, no $). */
export function plainAmount(cents: number): string {
	return (Math.abs(cents) / 100).toFixed(2);
}

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago": how long since a moment. */
export function ago(iso: string, now = new Date()): string {
	const minutes = Math.round((now.getTime() - Date.parse(iso)) / 60_000);
	if (minutes < 1) return 'just now';
	const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
	if (minutes < 60) return say(minutes, 'minute');
	const hours = Math.round(minutes / 60);
	if (hours < 24) return say(hours, 'hour');
	return say(Math.round(hours / 24), 'day');
}
