/**
 * Look ahead (DESIGN.md, Next ideas): each cash account's balance over the coming days, from
 * what's known to be coming. Everyday spending that isn't scheduled is left out on purpose.
 *
 * - Scheduled transactions, including transfers between your accounts. Ones still waiting to
 *   be checked count too, marked as such.
 * - Anything already entered with a date after today.
 * - Card payments, estimated: each card is paid in full on your usual day, from the account
 *   you paid it from last, learned from your recent payments. On a split card you pay your
 *   share (the partner's part is taken off). Scheduled charges on the card add to its next
 *   payment. A card you schedule payments for yourself isn't estimated.
 */
import type { DB } from './db/index.ts';
import { nextDate } from '../schedules.ts';
import { allSchedules } from './scheduled.ts';
import { partnerBalance } from './ledger.ts';

type Cents = number;

export const WARN_SETTING = 'forecast_warn_below';
/** $1,000 by default; changed in Settings. */
export const DEFAULT_WARN: Cents = 100000;
/** How many recent card payments the usual day and account are learned from. */
const PAYMENTS_LEARNED = 3;

export interface ForecastEvent {
	date: string;
	accountId: number;
	payee: string;
	amount: Cents;
	/** A card payment Tanuki worked out, not one you entered. */
	estimated: boolean;
	/** A scheduled one brought over from YNAB that you haven't checked yet. */
	unchecked: boolean;
}

export interface ForecastAccount {
	id: number;
	name: string;
	start: Cents;
	/** The balance at the end of each day, from today. */
	days: Cents[];
	lowest: { date: string; balance: Cents };
	/** The first day it would drop below the warning level (and below today's balance). */
	below: { date: string; balance: Cents } | null;
	/** Money is scheduled to go out of it, but none to come in. */
	nothingIn: boolean;
}

export interface Forecast {
	from: string;
	to: string;
	dates: string[];
	accounts: ForecastAccount[];
	events: ForecastEvent[];
	warnBelow: Cents;
	/** Cards with no payments to learn from (nothing is estimated for them). */
	unknownCards: string[];
}

const DAY = 86_400_000;
const addDays = (date: string, n: number) =>
	new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** That day in a month, or the month's last day if it's shorter. */
function onDay(month: string, day: number): string {
	const [y, m] = month.split('-').map(Number);
	const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
	return `${month.slice(0, 7)}-${String(Math.min(day, last)).padStart(2, '0')}`;
}
const nextMonth = (date: string) => {
	const [y, m] = date.split('-').map(Number);
	return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

export function warnBelow(db: DB): Cents {
	const v = db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(WARN_SETTING) as
		string | undefined;
	const n = v === undefined ? NaN : Number(v);
	return Number.isFinite(n) ? n : DEFAULT_WARN;
}

export function setWarnBelow(db: DB, amount: Cents) {
	db.prepare(
		`INSERT INTO settings (key, value) VALUES (?, ?)
		 ON CONFLICT (key) DO UPDATE SET value = excluded.value`
	).run(WARN_SETTING, String(amount));
}

interface Acct {
	id: number;
	name: string;
	kind: string;
	on_budget: number;
	role: string | null;
	partner_id: string | null;
}

export function forecast(db: DB, today: string, days = 90): Forecast {
	const to = addDays(today, days);
	const accounts = db
		.prepare(
			`SELECT id, name, kind, on_budget, role, partner_id FROM accounts
			 WHERE closed = 0 ORDER BY sort IS NULL, sort, name`
		)
		.all() as Acct[];
	const byId = new Map(accounts.map((a) => [a.id, a]));
	const isCash = (id: number | null) => {
		const a = id === null ? undefined : byId.get(id);
		return !!a && a.on_budget === 1 && a.kind !== 'credit';
	};
	const isCard = (id: number | null) => {
		const a = id === null ? undefined : byId.get(id);
		return !!a && a.on_budget === 1 && a.kind === 'credit';
	};

	const events: ForecastEvent[] = [];
	/** Scheduled charges (your part) on each card, by date: they go into its next payment. */
	const cardCharges = new Map<number, { date: string; amount: Cents }[]>();
	const scheduledPayments = new Set<number>();

	// Entered already, dated after today.
	for (const t of db
		.prepare(
			`SELECT account_id, date, payee, amount FROM transactions
			 WHERE date > ? AND date <= ? ORDER BY date, id`
		)
		.all(today, to) as { account_id: number; date: string; payee: string; amount: number }[])
		if (isCash(t.account_id))
			events.push({
				date: t.date,
				accountId: t.account_id,
				payee: t.payee,
				amount: t.amount,
				estimated: false,
				unchecked: false
			});

	// Scheduled.
	for (const s of allSchedules(db)) {
		const day = s.unit === 'month' || s.unit === 'year' ? Number(s.nextDate.slice(8)) : null;
		for (let d = s.nextDate; d <= to; d = nextDate(d, s.every, s.unit, day)) {
			if (d > today) {
				const other = s.transferAccountId;
				const sides: [number, Cents, string][] = [[s.accountId, s.amount, s.payee]];
				if (other !== null)
					sides.push([other, -s.amount, `Transfer: ${byId.get(s.accountId)?.name ?? ''}`]);
				for (const [id, amount, payee] of sides) {
					if (isCash(id))
						events.push({
							date: d,
							accountId: id,
							payee,
							amount,
							estimated: false,
							unchecked: s.needsCheck
						});
					else if (isCard(id)) {
						// Money into a card from one of your accounts is a payment you scheduled.
						if (other !== null && amount > 0) scheduledPayments.add(id);
						else if (other === null)
							cardCharges.set(id, [
								...(cardCharges.get(id) ?? []),
								{ date: d, amount: amount - s.partnerShare }
							]);
					}
				}
			}
			if (s.unit === 'once') break;
		}
	}

	// Card payments, estimated from your recent ones.
	const unknownCards: string[] = [];
	const recentPayments = db.prepare(
		`SELECT t.date, peer.account_id AS from_account FROM transactions t
		 JOIN transactions peer ON peer.id = t.transfer_peer_id
		 JOIN accounts f ON f.id = peer.account_id
		 WHERE t.account_id = ? AND t.kind = 'transfer' AND t.amount > 0
		   AND f.on_budget = 1 AND f.kind <> 'credit' AND f.closed = 0
		 ORDER BY t.date DESC, t.id DESC LIMIT ${PAYMENTS_LEARNED}`
	);
	const balanceOn = db.prepare(
		'SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account_id = ? AND date <= ?'
	);
	for (const card of accounts.filter((a) => isCard(a.id))) {
		if (scheduledPayments.has(card.id)) continue;
		const paid = recentPayments.all(card.id) as { date: string; from_account: number }[];
		const owes = -(balanceOn.pluck().get(card.id, today) as number);
		if (!paid.length) {
			if (owes > 0) unknownCards.push(card.name);
			continue;
		}
		const daysOf = paid.map((p) => Number(p.date.slice(8))).sort((a, b) => a - b);
		const usualDay = daysOf[Math.floor(daysOf.length / 2)];
		const from = paid[0].from_account;
		const partner =
			card.role === 'split' && card.partner_id ? partnerBalance(db, card.partner_id, today) : 0;
		// The first payment date after today on the usual day, and not a second one in a month
		// that's already been paid.
		const lastPaid = paid[0].date;
		let due = onDay(today.slice(0, 7), usualDay);
		while (due <= today || due.slice(0, 7) === lastPaid.slice(0, 7))
			due = onDay(nextMonth(due), usualDay);
		const charges = cardCharges.get(card.id) ?? [];
		let carried = owes - (partner ?? 0);
		let since = today;
		for (; due <= to; due = onDay(nextMonth(due), usualDay)) {
			const amount =
				carried -
				charges.filter((c) => c.date > since && c.date <= due).reduce((s, c) => s + c.amount, 0);
			carried = 0;
			since = due;
			if (amount > 0)
				events.push({
					date: due,
					accountId: from,
					payee: `${card.name} payment`,
					amount: -amount,
					estimated: true,
					unchecked: false
				});
		}
	}

	events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

	const dates = Array.from({ length: days + 1 }, (_, i) => addDays(today, i));
	const warn = warnBelow(db);
	const cash = accounts.filter((a) => isCash(a.id));
	return {
		from: today,
		to,
		dates,
		warnBelow: warn,
		unknownCards,
		events,
		accounts: cash.map((a) => {
			const start = balanceOn.pluck().get(a.id, today) as number;
			const mine = events.filter((e) => e.accountId === a.id);
			let balance = start;
			let i = 0;
			const series = dates.map((d) => {
				while (i < mine.length && mine[i].date <= d) balance += mine[i++].amount;
				return balance;
			});
			let low = 0;
			series.forEach((v, k) => {
				if (v < series[low]) low = k;
			});
			// An account already below the level (a small cash wallet) only warns if it drops.
			const firstBelow = series.findIndex((v) => v < warn && v < start);
			return {
				id: a.id,
				name: a.name,
				start,
				days: series,
				lowest: { date: dates[low], balance: series[low] },
				below: firstBelow < 0 ? null : { date: dates[firstBelow], balance: series[firstBelow] },
				nothingIn: mine.some((e) => e.amount < 0) && !mine.some((e) => e.amount > 0)
			};
		})
	};
}
