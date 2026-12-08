/**
 * Tidy scheduled transactions brought over from YNAB, which didn't say how often each one
 * repeats. For each schedule still waiting to be checked:
 *  - delete it if its account is closed, or it's a transfer to a closed account;
 *  - guess how often it repeats: yearly if YNAB's next date is months away, otherwise the
 *    usual gap between past transactions in the same account with the same payee and a
 *    similar amount;
 *  - move its next date on from the latest of those, past today.
 * It stays "to check": the account page shows the guess with "Looks right" or Change.
 *
 *   npx tsx scripts/tidy-schedules.ts [dbFile] [--dry-run]
 *
 * Back up the database first.
 */
import { openDb } from '../src/lib/server/db/index.ts';
import { nextDate, repeatWords, type Unit } from '../src/lib/server/scheduled.ts';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const dbFile = args.find((a) => !a.startsWith('--')) ?? 'data/tanuki.db';
const db = openDb(dbFile);
const today = new Date().toLocaleDateString('en-CA');

const DAY = 86_400_000;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** The repeat closest to a gap in days. */
function fromGap(gap: number): [number, Unit] {
	const options: [number, number, Unit][] = [
		[7, 1, 'week'],
		[14, 2, 'week'],
		[30, 1, 'month'],
		[61, 2, 'month'],
		[91, 3, 'month'],
		[182, 6, 'month'],
		[365, 1, 'year']
	];
	if (gap > 400) return [1, 'year']; // a year or more apart (some years missed)
	let best = options[0];
	for (const o of options) if (Math.abs(o[0] - gap) < Math.abs(best[0] - gap)) best = o;
	return [best[1], best[2]];
}

interface Row {
	id: number;
	account_id: number;
	account: string;
	closed: number;
	next_date: string;
	payee: string;
	amount: number;
}
const schedules = db
	.prepare(
		`SELECT s.id, s.account_id, a.name AS account, a.closed, s.next_date, s.payee, s.amount
		 FROM scheduled_transactions s JOIN accounts a ON a.id = s.account_id
		 WHERE s.needs_check = 1 ORDER BY a.name, s.payee`
	)
	.all() as Row[];
const closedNames = new Set(
	db.prepare('SELECT name FROM accounts WHERE closed = 1').pluck().all() as string[]
);
const history = db.prepare(
	`SELECT date, amount FROM transactions
	 WHERE account_id = ? AND payee = ? AND source <> 'scheduled' ORDER BY date`
);
const remove = db.prepare('DELETE FROM scheduled_transactions WHERE id = ?');
const update = db.prepare(
	'UPDATE scheduled_transactions SET every = ?, unit = ?, day = ?, next_date = ? WHERE id = ?'
);

db.transaction(() => {
	for (const s of schedules) {
		const label = `${s.account} · ${s.payee} ${(s.amount / 100).toFixed(2)}`;
		const transferTo = s.payee.match(/^Transfer : (.+)$/)?.[1];
		if (s.closed || (transferTo && closedNames.has(transferTo))) {
			console.log(`delete   ${label} (closed account)`);
			if (!dryRun) remove.run(s.id);
			continue;
		}
		// Past ones like it: same payee, amount within a quarter.
		const past = (history.all(s.account_id, s.payee) as { date: string; amount: number }[]).filter(
			(t) => Math.abs(t.amount - s.amount) <= Math.abs(s.amount) * 0.25
		);
		const dates = past.map((t) => t.date);
		let gap: number;
		// YNAB puts a yearly one's next date months ahead: trust that over a busy payee's history.
		const farOff = days(today, s.next_date) > 62;
		if (farOff) gap = 365;
		else if (dates.length >= 2) gap = median(dates.slice(1).map((d, i) => days(dates[i], d)));
		else if (dates.length === 1) gap = days(dates[0], s.next_date);
		else gap = 30; // nothing to go on
		const [every, unit] = fromGap(gap);
		let next = dates.length && !farOff ? dates[dates.length - 1] : s.next_date;
		const day = unit === 'week' ? null : Number(next.slice(8));
		while (next <= today || (!farOff && dates.length && next === dates[dates.length - 1]))
			next = nextDate(next, every, unit, day);
		console.log(
			`${repeatWords(every, unit).padEnd(16)} next ${next}  ${label}  (${dates.length} past)`
		);
		if (!dryRun) update.run(every, unit, day, next, s.id);
	}
})();
if (dryRun) console.log('\nDry run: nothing changed.');
