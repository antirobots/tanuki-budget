/**
 * The subscription finder (DESIGN.md "Subscription finder"): charges that repeat, found from
 * the transactions each time they're asked for. Only the household's choices are stored
 * (Not a subscription, which group, "I cancelled it"), by payee.
 */
import { formatMoney, type Cents } from '../money.ts';
import { shortDate } from '../format.ts';
import type { DB } from './db/index.ts';
import { nextDate, type Unit } from '../schedules.ts';
import { saveSchedule } from './scheduled.ts';

export class SubscriptionProblem extends Error {}

export type Group = 'subscription' | 'bill';
export type Status = 'active' | 'stopped' | 'cancelled';

interface Interval {
	every: number;
	unit: Unit;
	days: number;
	label: string;
	perYear: number;
}

const INTERVALS: Interval[] = [
	{ every: 1, unit: 'week', days: 7, label: 'Every week', perYear: 52 },
	{ every: 2, unit: 'week', days: 14, label: 'Every 2 weeks', perYear: 26 },
	{ every: 1, unit: 'month', days: 30.44, label: 'Every month', perYear: 12 },
	{ every: 3, unit: 'month', days: 91.31, label: 'Every 3 months', perYear: 4 },
	{ every: 1, unit: 'year', days: 365.25, label: 'Every year', perYear: 1 }
];

/** A gap counts as regular within this share of the interval. */
const GAP_SLACK = 0.2;
/** Most gaps must be regular. */
const REGULAR_SHARE = 0.6;
/** Charges within this share of the usual amount belong together (a price rise of a
 * quarter still does; one-off purchases from the same shop usually don't). */
const AMOUNT_SLACK = 0.35;
/** A price is steady when charges differ by no more than this share. */
const STEADY = 0.02;
/** A rise is worth pointing out from 2% and 50¢. */
const RISE_SHARE = 0.02;
const RISE_MIN = 50;
/** A rise is news for this long after the first charge at the new price. */
const RISE_NEWS_DAYS = 90;
/** Late by half an interval: stopped. */
const LATE_SHARE = 0.5;
/** A stop is news (a note in the Inbox) for this long after the charge was due. */
const STOP_NEWS_DAYS = 90;
/** A subscription is guessed below this amount; above it, a bill. */
const SUBSCRIPTION_MAX = 10_000;
/** A yearly charge due within this many days is pointed out. */
const YEARLY_SOON_DAYS = 30;

export interface Charge {
	id: number;
	date: string;
	/** Positive: what was charged. */
	amount: Cents;
	/** Positive: your share of it (less a partner's share on a split card). */
	yours: Cents;
	accountId: number;
	categoryId: number | null;
}

export interface Subscription {
	key: string;
	payee: string;
	accountId: number;
	accountName: string;
	categoryId: number | null;
	categoryName: string | null;
	every: number;
	unit: Unit;
	intervalLabel: string;
	/** The latest charge (positive). */
	latest: Cents;
	latestDate: string;
	/** Your share of the latest charge. */
	yours: Cents;
	/** Amounts differ from charge to charge (a bill that varies): shown as "about". */
	varies: boolean;
	/** Your share over a year, at today's price (an average when it varies). */
	perYear: Cents;
	count: number;
	firstDate: string;
	/** When the next charge is expected. */
	nextDate: string;
	group: Group;
	status: Status;
	hidden: boolean;
	/** The price before the latest rise, and when it rose: only while it's news. */
	rose: { from: Cents; to: Cents; on: string } | null;
	/** Started repeating only recently. */
	isNew: boolean;
	/** A yearly charge due soon. */
	yearlySoon: boolean;
	/** Stopped recently enough to be news. */
	stoppedRecently: boolean;
	scheduledId: number | null;
	/** Marked by hand rather than found. */
	manual: boolean;
	charges: Charge[];
}

export interface Note {
	/** Unique for this news, so it shows once. */
	id: string;
	key: string;
	payee: string;
	text: string;
}

const median = (xs: number[]) => {
	const s = [...xs].sort((a, b) => a - b);
	const m = Math.floor(s.length / 2);
	return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;
const addDays = (date: string, days: number) =>
	new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const payeeKey = (payee: string) => payee.trim().toLowerCase();

/**
 * Whether a payee's charges repeat, and how often. Charges far from the usual amount (a
 * one-off purchase from the same shop) are left out first.
 */
export function findRepeat<T extends Charge>(
	charges: T[]
): { interval: Interval; charges: T[] } | null {
	const usual = median(charges.map((c) => c.amount));
	const kept = charges.filter((c) => Math.abs(c.amount - usual) <= usual * AMOUNT_SLACK);
	const isYearly = (gap: number) => Math.abs(gap - 365.25) <= 365.25 * GAP_SLACK;
	if (kept.length < 2 || kept.length < charges.length * REGULAR_SHARE) return null;
	const gaps = kept.slice(1).map((c, i) => daysBetween(kept[i].date, c.date));
	const typical = median(gaps);
	const interval = INTERVALS.find((i) => Math.abs(typical - i.days) <= i.days * GAP_SLACK);
	if (!interval) return null;
	// Two charges a year apart are a yearly one only at the same price (not a café visited
	// twice).
	const samePrice =
		kept.length === 2 && Math.abs(kept[0].amount - kept[1].amount) <= kept[1].amount * STEADY;
	if (kept.length < 3 && !(interval.unit === 'year' && gaps.every(isYearly) && samePrice))
		return null;
	const regular = gaps.filter((g) => Math.abs(g - interval.days) <= interval.days * GAP_SLACK);
	if (regular.length < gaps.length * REGULAR_SHARE) return null;
	return { interval, charges: kept };
}

/** The latest price rise, while it's news: from a steady price to a higher one. */
function riseOf(charges: Charge[], today: string): Subscription['rose'] {
	const latest = charges[charges.length - 1];
	let i = charges.length - 1;
	while (i > 0 && Math.abs(charges[i - 1].amount - latest.amount) <= latest.amount * STEADY) i--;
	if (i === 0) return null;
	const before = charges.slice(0, i).slice(-3);
	const from = before[before.length - 1].amount;
	const steady = before.every((c) => Math.abs(c.amount - from) <= from * STEADY);
	const up = latest.amount - from;
	if (!steady || up < RISE_MIN || up < from * RISE_SHARE) return null;
	if (daysBetween(charges[i].date, today) > RISE_NEWS_DAYS) return null;
	return { from, to: latest.amount, on: charges[i].date };
}

/** Every repeating charge, hidden ones included (marked), newest first within each group. */
export function findSubscriptions(db: DB, today: string): Subscription[] {
	const rows = db
		.prepare(
			`SELECT t.id, t.date, t.payee, -t.amount AS amount, -(t.amount - t.partner_share) AS yours,
			        t.account_id AS accountId, t.source,
			        (SELECT l.category_id FROM transaction_lines l WHERE l.transaction_id = t.id
			         ORDER BY l.id LIMIT 1) AS categoryId
			 FROM transactions t
			 WHERE t.kind = 'regular' AND t.amount < 0 AND t.transfer_peer_id IS NULL
			   AND t.date <= ? AND TRIM(t.payee) != ''
			 ORDER BY t.date, t.id`
		)
		.all(today) as (Charge & { payee: string; source: string })[];

	const flagged = new Set(
		db.prepare('SELECT payee_key FROM subscription_flags').pluck().all() as string[]
	);
	const byPayee = new Map<string, (Charge & { payee: string })[]>();
	for (const r of rows) {
		const k = payeeKey(r.payee);
		// Charges entered from a schedule aren't evidence of repeating (the schedule made them),
		// unless you marked the payee yourself.
		if (r.source === 'scheduled' && !flagged.has(k)) continue;
		const list = byPayee.get(k);
		if (list) list.push(r);
		else byPayee.set(k, [r]);
	}

	const choices = new Map(
		(
			db
				.prepare(
					'SELECT payee_key AS key, hidden, group_choice AS groupChoice, cancelled_after AS cancelledAfter FROM subscription_choices'
				)
				.all() as {
				key: string;
				hidden: number;
				groupChoice: Group | null;
				cancelledAfter: string | null;
			}[]
		).map((c) => [c.key, c])
	);
	const flags = new Map(
		(
			db.prepare('SELECT payee_key AS key, amount, every, unit FROM subscription_flags').all() as {
				key: string;
				amount: Cents;
				every: number;
				unit: Unit;
			}[]
		).map((f) => [f.key, f])
	);
	const accountName = db.prepare('SELECT name FROM accounts WHERE id = ?').pluck();
	const categoryName = db.prepare('SELECT name FROM categories WHERE id = ?').pluck();
	const schedules = db
		.prepare(
			`SELECT s.id, s.payee, s.account_id AS accountId FROM scheduled_transactions s
			 JOIN accounts a ON a.id = s.account_id WHERE a.closed = 0 AND s.amount < 0`
		)
		.all() as { id: number; payee: string; accountId: number }[];

	const found: Subscription[] = [];
	for (const [key, all] of byPayee) {
		// Marked by hand: that payee at about that amount, repeating as chosen.
		const flag = flags.get(key);
		const flagged = flag
			? INTERVALS.find((i) => i.every === flag.every && i.unit === flag.unit)
			: undefined;
		let repeat: { interval: Interval; charges: (Charge & { payee: string })[] } | null = null;
		if (flag && flagged) {
			const near = all.filter(
				(c) => Math.abs(c.amount - flag.amount) <= flag.amount * AMOUNT_SLACK
			);
			if (near.length) repeat = { interval: flagged, charges: near };
		} else if (all.length >= 2) repeat = findRepeat(all);
		if (!repeat) continue;
		const { interval, charges } = repeat;
		const last = charges[charges.length - 1];
		const amounts = charges.map((c) => c.amount);
		// One price rise isn't varying; a bill that changes again and again (hydro) is.
		const recent = amounts.slice(-4);
		const changes = recent
			.slice(1)
			.filter((a, i) => Math.abs(a - recent[i]) > Math.max(a, recent[i]) * STEADY).length;
		const varies = changes >= 2;
		const choice = choices.get(key);
		const day = interval.unit === 'week' ? null : Number(last.date.slice(8, 10));
		const next = nextDate(last.date, interval.every, interval.unit, day);
		const late = daysBetween(next, today) > interval.days * LATE_SHARE;
		const cancelled = !!choice?.cancelledAfter && choice.cancelledAfter >= last.date;
		const status: Status = cancelled ? 'cancelled' : late ? 'stopped' : 'active';
		const yoursEach = varies
			? Math.round(charges.slice(-3).reduce((s, c) => s + c.yours, 0) / Math.min(3, charges.length))
			: last.yours;
		const guess: Group = !varies && last.amount < SUBSCRIPTION_MAX ? 'subscription' : 'bill';
		const scheduled =
			schedules.find((s) => payeeKey(s.payee) === key && s.accountId === last.accountId) ??
			schedules.find((s) => payeeKey(s.payee) === key);
		found.push({
			key,
			payee: last.payee,
			accountId: last.accountId,
			accountName: accountName.get(last.accountId) as string,
			categoryId: last.categoryId,
			categoryName: last.categoryId === null ? null : (categoryName.get(last.categoryId) as string),
			every: interval.every,
			unit: interval.unit,
			intervalLabel: interval.label,
			latest: last.amount,
			latestDate: last.date,
			yours: last.yours,
			varies,
			perYear: Math.round(yoursEach * interval.perYear),
			count: charges.length,
			firstDate: charges[0].date,
			nextDate: next,
			group: choice?.groupChoice ?? guess,
			status,
			hidden: choice?.hidden === 1,
			rose: status === 'active' && !varies ? riseOf(charges, today) : null,
			stoppedRecently: status === 'stopped' && daysBetween(next, today) <= STOP_NEWS_DAYS,
			isNew:
				!flag &&
				status === 'active' &&
				!scheduled &&
				daysBetween(charges[0].date, today) <= interval.days * 3.5 &&
				interval.unit !== 'year',
			yearlySoon:
				status === 'active' &&
				interval.unit === 'year' &&
				daysBetween(today, next) >= 0 &&
				daysBetween(today, next) <= YEARLY_SOON_DAYS,
			scheduledId: scheduled?.id ?? null,
			manual: !!flag,
			charges
		});
	}
	return joinRenamed(found, today).sort(
		(a, b) => b.perYear - a.perYear || a.payee.localeCompare(b.payee)
	);
}

/**
 * A payee renamed by the bank ("Amazon Prime Membership", then "Amazon Prime") looks like one
 * stopping and another starting. Joined when the new one starts about an interval after the
 * old one's last charge, repeats the same way, and starts at the same price in the same
 * category.
 */
function joinRenamed(found: Subscription[], today: string): Subscription[] {
	const gone = new Set<Subscription>();
	for (const old of found) {
		if (old.status === 'active') continue;
		const days = INTERVALS.find((i) => i.every === old.every && i.unit === old.unit)!.days;
		const next = found.find(
			(n) =>
				n !== old &&
				!gone.has(n) &&
				n.every === old.every &&
				n.unit === old.unit &&
				n.categoryId === old.categoryId &&
				n.firstDate > old.latestDate &&
				daysBetween(old.latestDate, n.firstDate) <= days * (1 + GAP_SLACK) &&
				Math.abs(n.charges[0].amount - old.latest) <= old.latest * STEADY
		);
		if (!next) continue;
		next.charges = [...old.charges, ...next.charges];
		next.count = next.charges.length;
		next.firstDate = old.firstDate;
		next.isNew = next.isNew && daysBetween(next.firstDate, today) <= days * 3.5;
		gone.add(old);
	}
	return found.filter((s) => !gone.has(s));
}

/** What's worth a note: a rise, a stop, a new one, a yearly one coming up. */
export function notesFor(subs: Subscription[], today: string): Note[] {
	const money = (c: Cents) => formatMoney(c);
	const date = (d: string) => shortDate(d, today);
	const notes: Note[] = [];
	for (const s of subs) {
		// Only subscriptions: bills (rent, insurance, loans) aren't news here.
		if (s.hidden || s.group !== 'subscription') continue;
		if (s.rose)
			notes.push({
				id: `rose:${s.key}:${s.rose.on}`,
				key: s.key,
				payee: s.payee,
				text: `${s.payee} went up from ${money(s.rose.from)} to ${money(s.rose.to)} on ${date(s.rose.on)}.`
			});
		if (s.stoppedRecently)
			notes.push({
				id: `stopped:${s.key}:${s.latestDate}`,
				key: s.key,
				payee: s.payee,
				text: `${s.payee} hasn't charged since ${date(s.latestDate)}. Did you cancel it?`
			});
		if (s.isNew)
			notes.push({
				id: `new:${s.key}:${s.firstDate}`,
				key: s.key,
				payee: s.payee,
				text: `New: ${s.payee}, ${money(s.latest)} ${s.intervalLabel.toLowerCase()}.`
			});
		if (s.yearlySoon)
			notes.push({
				id: `yearly:${s.key}:${s.nextDate}`,
				key: s.key,
				payee: s.payee,
				text: `${s.payee} (${money(s.latest)} a year) is due around ${date(s.nextDate)}.`
			});
	}
	return notes;
}

/** Notes not shown yet. */
export function unseenNotes(db: DB, today: string): Note[] {
	const seen = new Set(db.prepare('SELECT note FROM subscription_seen').pluck().all() as string[]);
	return notesFor(findSubscriptions(db, today), today).filter((n) => !seen.has(n.id));
}

export function markSeen(db: DB, ids: string[], now = new Date()) {
	const put = db.prepare('INSERT OR IGNORE INTO subscription_seen (note, seen_at) VALUES (?, ?)');
	db.transaction(() => {
		for (const id of ids) put.run(id, now.toISOString());
	})();
}

function choose(db: DB, key: string, set: string, value: unknown) {
	db.prepare(
		`INSERT INTO subscription_choices (payee_key, ${set}) VALUES (?, ?)
		 ON CONFLICT (payee_key) DO UPDATE SET ${set} = excluded.${set}`
	).run(key, value);
}

/** "Not a subscription", or showing one again (as a subscription, even if it looked like a
 * bill). */
export function setHidden(db: DB, key: string, hidden: boolean) {
	db.transaction(() => {
		choose(db, key, 'hidden', hidden ? 1 : 0);
		if (!hidden) choose(db, key, 'group_choice', 'subscription');
	})();
}

export function setGroup(db: DB, key: string, group: Group) {
	choose(db, key, 'group_choice', group);
}

/**
 * Mark a charge's payee as a subscription, at that charge's amount, repeating as chosen. It
 * also shows a hidden one again and takes back "I cancelled it".
 */
export function flagSubscription(db: DB, transactionId: number, repeat: string) {
	const t = db
		.prepare(
			`SELECT payee, -amount AS amount FROM transactions
			 WHERE id = ? AND kind = 'regular' AND amount < 0 AND transfer_peer_id IS NULL`
		)
		.get(transactionId) as { payee: string; amount: Cents } | undefined;
	if (!t || !t.payee.trim())
		throw new SubscriptionProblem('Only a charge with a payee can be one.');
	const [everyText, unit] = repeat.split(':');
	const every = Number(everyText);
	if (!INTERVALS.some((i) => i.every === every && i.unit === unit))
		throw new SubscriptionProblem('Choose how often it repeats.');
	const key = payeeKey(t.payee);
	db.transaction(() => {
		db.prepare(
			`INSERT INTO subscription_flags (payee_key, amount, every, unit) VALUES (?, ?, ?, ?)
			 ON CONFLICT (payee_key) DO UPDATE SET amount = excluded.amount,
			   every = excluded.every, unit = excluded.unit`
		).run(key, t.amount, every, unit);
		setHidden(db, key, false);
		setCancelled(db, key, null);
	})();
}

/**
 * Take a payee off the subscriptions: a flag is removed, and a subscription the finder still
 * finds is hidden, so it's gone either way.
 */
export function unflagSubscription(db: DB, transactionId: number, today: string) {
	const payee = db
		.prepare('SELECT payee FROM transactions WHERE id = ?')
		.pluck()
		.get(transactionId) as string | undefined;
	if (!payee) throw new SubscriptionProblem("That charge isn't there any more.");
	const key = payeeKey(payee);
	unflagKey(db, key, today);
}

/** The same, from the Subscriptions tab (by payee). */
export function unflagKey(db: DB, key: string, today: string) {
	db.transaction(() => {
		db.prepare('DELETE FROM subscription_flags WHERE payee_key = ?').run(key);
		const still = findSubscriptions(db, today).find((s) => s.key === key);
		if (still && !still.hidden) setHidden(db, key, true);
	})();
}

/**
 * What a payee is to the subscription list, for a transaction's row: 'flagged' (by hand),
 * 'found' (by the finder), or absent (not a subscription, or hidden).
 */
export function subscriptionStates(db: DB, today: string): Map<string, 'flagged' | 'found'> {
	const out = new Map<string, 'flagged' | 'found'>();
	for (const s of findSubscriptions(db, today))
		if (!s.hidden && s.group === 'subscription') out.set(s.key, s.manual ? 'flagged' : 'found');
	return out;
}

/** "Yes, I cancelled it": until it charges again after `lastCharge`. */
export function setCancelled(db: DB, key: string, lastCharge: string | null) {
	choose(db, key, 'cancelled_after', lastCharge);
}

/** "Schedule it": a scheduled transaction from what was found, so Look ahead counts it. */
export function scheduleFound(db: DB, key: string, today: string): number {
	const s = findSubscriptions(db, today).find((x) => x.key === key);
	if (!s) throw new SubscriptionProblem("That charge isn't repeating any more.");
	if (s.scheduledId !== null) throw new SubscriptionProblem("It's already scheduled.");
	if (s.status !== 'active') throw new SubscriptionProblem("It's stopped charging.");
	return saveSchedule(db, {
		accountId: s.accountId,
		nextDate: s.nextDate,
		payee: s.payee,
		amount: -s.latest,
		categoryId: s.categoryId,
		every: s.every,
		unit: s.unit
	});
}
