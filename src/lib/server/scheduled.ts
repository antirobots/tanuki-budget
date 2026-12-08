/**
 * Scheduled transactions (2026-12-06, as in YNAB): a transaction that repeats, or one that's
 * coming once. On its date it's entered in its account as pending, already approved, and
 * the bank's download is matched to it (importer.ts) instead of being added twice. Then the
 * schedule moves on to its next date; a one-off is done.
 *
 * A schedule can also be a transfer between two of your accounts: both sides are entered and
 * linked. It's kept on one account (the budget one, when only one side is) and shows on both.
 */
import { splitShare, type Cents } from '../money.ts';
import type { DB } from './db/index.ts';
import { nextDate, REPEATS, type Unit } from '../schedules.ts';

export { nextDate, REPEATS, repeatWords, type Unit } from '../schedules.ts';

export interface Schedule {
	id: number;
	accountId: number;
	nextDate: string;
	payee: string;
	memo: string;
	/** Negative for money out. */
	amount: Cents;
	partnerShare: Cents;
	categoryId: number | null;
	/** With "(hidden)" if the category is hidden. */
	categoryName: string | null;
	every: number;
	unit: Unit;
	/** Brought over without saying how often it repeats: waits until you've checked it. */
	needsCheck: boolean;
	/** For a transfer: the account on the other side (from this account's point of view). */
	transferAccountId: number | null;
}

export class ScheduleProblem extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

interface Row {
	id: number;
	account_id: number;
	next_date: string;
	payee: string;
	memo: string;
	amount: number;
	partner_share: number;
	category_id: number | null;
	category_name: string | null;
	every: number;
	unit: Unit;
	day: number | null;
	needs_check: number;
	transfer_account_id: number | null;
	account_name: string;
	transfer_account_name: string | null;
	account_role: 'split' | 'pot' | null;
	partner_id: string | null;
}

/** A schedule as seen from `from` (the other side of a transfer sees it reversed). */
const toSchedule = (r: Row, from = r.account_id): Schedule => {
	const mirrored = r.transfer_account_id !== null && from !== r.account_id;
	return {
		id: r.id,
		accountId: from,
		nextDate: r.next_date,
		payee:
			r.transfer_account_id === null
				? r.payee
				: `Transfer: ${mirrored ? r.account_name : r.transfer_account_name}`,
		memo: r.memo,
		amount: mirrored ? -r.amount : r.amount,
		partnerShare: r.partner_share,
		categoryId: r.category_id,
		categoryName: r.category_name,
		every: r.every,
		unit: r.unit,
		needsCheck: r.needs_check === 1,
		transferAccountId:
			r.transfer_account_id === null ? null : mirrored ? r.account_id : r.transfer_account_id
	};
};

const SELECT = `SELECT s.*, c.name || CASE WHEN c.hidden = 1 THEN ' (hidden)' ELSE '' END AS category_name,
	  own.name AS account_name, other.name AS transfer_account_name,
	  own.role AS account_role, own.partner_id
	FROM scheduled_transactions s LEFT JOIN categories c ON c.id = s.category_id
	JOIN accounts own ON own.id = s.account_id
	LEFT JOIN accounts other ON other.id = s.transfer_account_id`;

/** An account's schedules (including transfers into it), soonest first. */
export function listSchedules(db: DB, accountId: number): Schedule[] {
	return (
		db
			.prepare(
				`${SELECT} WHERE s.account_id = ? OR s.transfer_account_id = ? ORDER BY s.next_date, s.id`
			)
			.all(accountId, accountId) as Row[]
	).map((r) => toSchedule(r, accountId));
}

/** Every schedule on an open account, each from its own account's side. */
export function allSchedules(db: DB): Schedule[] {
	return (
		db.prepare(`${SELECT} WHERE own.closed = 0 ORDER BY s.next_date, s.id`).all() as Row[]
	).map((r) => toSchedule(r));
}

export interface ScheduleInput {
	id?: number;
	accountId: number;
	nextDate: string;
	payee: string;
	memo?: string;
	/** Negative for money out. */
	amount: Cents;
	categoryId: number | null;
	every: number;
	unit: Unit;
	/** A transfer to (money out) or from (money in) this account. */
	transferAccountId?: number | null;
}

interface AccountFacts {
	on_budget: number;
	role: string | null;
	partner_id: string | null;
	partner_share_pct: number | null;
	closed: number;
}

/** Add a schedule, or change one (which also counts as having checked it). */
export function saveSchedule(db: DB, input: ScheduleInput): number {
	const facts = db.prepare(
		'SELECT on_budget, role, partner_id, partner_share_pct, closed FROM accounts WHERE id = ?'
	);
	const page = input.accountId;
	let s = input;
	let account = facts.get(s.accountId) as AccountFacts | undefined;
	if (!account || account.closed) throw new ScheduleProblem('That account is closed.');
	const transferTo = s.transferAccountId ?? null;
	if (transferTo !== null) {
		const other = facts.get(transferTo) as AccountFacts | undefined;
		if (!other || other.closed || transferTo === s.accountId)
			throw new ScheduleProblem('Choose the other account.');
		// Kept on the budget side when only one side is in the budget.
		if (!account.on_budget && other.on_budget) {
			s = { ...s, accountId: transferTo, transferAccountId: s.accountId, amount: -s.amount };
			account = other;
		}
	}
	const otherOnBudget =
		transferTo !== null && !!(facts.get(s.transferAccountId!) as AccountFacts).on_budget;
	if (!DATE.test(s.nextDate)) throw new ScheduleProblem('Pick a date.');
	if (transferTo === null && !s.payee.trim()) throw new ScheduleProblem('Enter a payee.');
	if (!s.amount) throw new ScheduleProblem('Enter an amount.');
	if (!REPEATS.some(([e, u]) => e === s.every && u === s.unit))
		throw new ScheduleProblem('Choose how often it repeats.');
	// A transfer between two budget accounts has no category; into a tracking account
	// (a loan, say) it's spending, so it needs one.
	// Money coming in on a shared account is the partner's (as with downloads): no category.
	const partnersMoney =
		transferTo === null && !!account.role && !!account.partner_id && s.amount > 0;
	const needsCategory = !!account.on_budget && !otherOnBudget && !partnersMoney;
	if (needsCategory && s.categoryId === null)
		throw new ScheduleProblem('Choose a category: it will be in your budget.');
	const partnerShare =
		account.role && transferTo === null && !partnersMoney
			? splitShare(s.amount, account.partner_share_pct ?? 50).partner
			: 0;
	const day = s.unit === 'month' || s.unit === 'year' ? Number(s.nextDate.slice(8)) : null;
	const values = [
		s.nextDate,
		transferTo === null ? s.payee.trim() : '',
		(s.memo ?? '').trim(),
		s.amount,
		partnerShare,
		needsCategory ? s.categoryId : null,
		s.every,
		s.unit,
		day,
		s.accountId,
		s.transferAccountId ?? null
	];
	if (s.id) {
		const r = db
			.prepare(
				`UPDATE scheduled_transactions SET next_date = ?, payee = ?, memo = ?, amount = ?,
				   partner_share = ?, category_id = ?, every = ?, unit = ?, day = ?, needs_check = 0,
				   account_id = ?, transfer_account_id = ?
				 WHERE id = ? AND (account_id = ? OR transfer_account_id = ?)`
			)
			.run(...values, s.id, page, page);
		if (!r.changes) throw new ScheduleProblem('That scheduled transaction is gone.');
		return s.id;
	}
	return Number(
		db
			.prepare(
				`INSERT INTO scheduled_transactions (next_date, payee, memo, amount, partner_share,
				   category_id, every, unit, day, account_id, transfer_account_id, source)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual')`
			)
			.run(...values).lastInsertRowid
	);
}

/** "Looks right": a schedule brought over from YNAB starts being entered on its dates. */
export function confirmSchedule(db: DB, id: number) {
	db.prepare('UPDATE scheduled_transactions SET needs_check = 0 WHERE id = ?').run(id);
}

export function deleteSchedule(db: DB, id: number) {
	db.prepare('DELETE FROM scheduled_transactions WHERE id = ?').run(id);
}

/**
 * Enter every schedule that has come due by `today` (catching up if the app wasn't opened),
 * then move each on to its next date. Run on every page load, like loan payments.
 */
export function enterDue(db: DB, today: string): number {
	const due = db
		.prepare(
			`${SELECT} JOIN accounts a ON a.id = s.account_id
			 WHERE s.next_date <= ? AND s.needs_check = 0 AND a.closed = 0`
		)
		.all(today) as Row[];
	if (!due.length) return 0;
	const onBudget = db.prepare('SELECT on_budget FROM accounts WHERE id = ?').pluck();
	const insert = db.prepare(
		`INSERT INTO transactions (account_id, date, payee, memo, amount, cleared, kind,
		   partner_share, source, approved)
		 VALUES (?, ?, ?, ?, ?, 'uncleared', 'regular', ?, 'scheduled', 1)`
	);
	const insertSide = db.prepare(
		`INSERT INTO transactions (account_id, date, payee, memo, amount, cleared, kind,
		   partner_share, source, approved)
		 VALUES (?, ?, ?, ?, ?, 'uncleared', 'transfer', 0, 'scheduled', 1)`
	);
	const insertPartner = db.prepare(
		`INSERT INTO transactions (account_id, date, payee, memo, amount, cleared, kind, person_id,
		   partner_share, source, approved)
		 VALUES (?, ?, ?, ?, ?, 'uncleared', ?, ?, 0, 'scheduled', 1)`
	);
	const pair = db.prepare('UPDATE transactions SET transfer_peer_id = ? WHERE id = ?');
	const line = db.prepare(
		'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
	);
	const move = db.prepare('UPDATE scheduled_transactions SET next_date = ? WHERE id = ?');
	const done = db.prepare('DELETE FROM scheduled_transactions WHERE id = ?');
	let entered = 0;
	db.transaction(() => {
		for (const s of due) {
			let date = s.next_date;
			while (date <= today) {
				if (s.transfer_account_id !== null) {
					const a = Number(
						insertSide.run(
							s.account_id,
							date,
							`Transfer: ${s.transfer_account_name}`,
							s.memo,
							s.amount
						).lastInsertRowid
					);
					const b = Number(
						insertSide.run(
							s.transfer_account_id,
							date,
							`Transfer: ${s.account_name}`,
							s.memo,
							-s.amount
						).lastInsertRowid
					);
					pair.run(b, a);
					pair.run(a, b);
					if (s.category_id !== null && onBudget.get(s.account_id))
						line.run(a, s.category_id, s.amount);
				} else if (s.account_role && s.partner_id && s.amount > 0) {
					insertPartner.run(
						s.account_id,
						date,
						s.payee,
						s.memo,
						s.amount,
						s.account_role === 'split' ? 'partner_payment' : 'partner_contribution',
						s.partner_id
					);
				} else {
					const id = Number(
						insert.run(s.account_id, date, s.payee, s.memo, s.amount, s.partner_share)
							.lastInsertRowid
					);
					if (onBudget.get(s.account_id)) line.run(id, s.category_id, s.amount - s.partner_share);
				}
				entered++;
				if (s.unit === 'once') break;
				date = nextDate(date, s.every, s.unit, s.day);
			}
			if (s.unit === 'once') done.run(s.id);
			else move.run(date, s.id);
		}
	})();
	return entered;
}
