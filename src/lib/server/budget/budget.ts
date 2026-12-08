/**
 * The budget (DESIGN.md D8): Ready to Assign, and each category's Assigned, Activity and
 * Available, month by month from the budget's start month.
 *
 * - A category's Available is its opening balance (going into the start month), plus
 *   everything assigned to it, plus its activity, from the start month to this month.
 *   Overspending stays negative and carries forward until covered: one rule for cash and
 *   credit.
 * - Activity is your part of every transaction in a budget account, by category. On a
 *   split account that is your share only.
 * - A card payment category fills up as you spend on that card (the categorised part,
 *   so on a split account only your share) and empties as you pay the card from another
 *   budget account.
 * - A shared pot's category works the same way (D4): each bill paid from the pot moves
 *   your share of it in, and your transfers into the pot take it out. What it holds is
 *   Owed to the pot (negative: you're ahead).
 * - Ready to Assign is its opening amount, plus money categorised as Ready to Assign,
 *   less everything assigned (in any month: assigning ahead uses money now).
 */
import type { Cents } from '../../money.ts';
import { todayIso } from '../../format.ts';
import type { DB } from '../db/index.ts';
import { cycleStart, loadTargets, savesUp, targetStatus, type TargetStatus } from './targets.ts';

export type Month = string; // 'YYYY-MM'

export const monthOf = (date: string): Month => date.slice(0, 7);

export function addMonths(month: Month, n: number): Month {
	const [y, m] = month.split('-').map(Number);
	const i = y * 12 + (m - 1) + n;
	return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

export function budgetStart(db: DB): Month | null {
	return (
		(db.prepare(`SELECT value FROM settings WHERE key = 'budget_start'`).pluck().get() as
			string | undefined) ?? null
	);
}

function readyToAssignCategory(db: DB): number {
	const id = db
		.prepare(`SELECT id FROM categories WHERE kind = 'ready_to_assign' ORDER BY id LIMIT 1`)
		.pluck()
		.get() as number | undefined;
	if (id === undefined) throw new Error('There is no Ready to Assign category');
	return id;
}

/**
 * Cash in budget accounts before a date. Cards (and loans) are left out: what you owe on
 * a card is covered by its payment category, and any debt beyond that is just debt, not
 * a claim on Ready to Assign (as in YNAB). Shared pots are left out too: what's in them
 * belongs to the pot (D4).
 */
function cashBefore(db: DB, date: string): Cents {
	return db
		.prepare(
			`SELECT COALESCE(SUM(t.amount), 0) FROM transactions t
			 JOIN accounts a ON a.id = t.account_id
			 WHERE a.on_budget = 1 AND a.kind NOT IN ('credit', 'loan')
			   AND COALESCE(a.role, '') <> 'pot' AND t.date < ?`
		)
		.pluck()
		.get(date) as number;
}

/**
 * Start Tanuki's budget at `month`. Each category opens with the balance it had going
 * into that month in the imported history (YNAB's plan), if there is one; assignments
 * already made for that month and later are kept. Cash in budget accounts that isn't in
 * a category then is Ready to Assign. Without history, all of it is; card debt from
 * before is left for its payment category to catch up on.
 */
export function startBudget(db: DB, month: Month) {
	db.transaction(() => {
		if (budgetStart(db)) throw new Error('The budget has already started');
		const rta = readyToAssignCategory(db);
		const history = db
			.prepare(
				'SELECT category_id AS id, assigned, activity, available FROM ynab_plan_history WHERE month = ?'
			)
			.all(month) as { id: number; assigned: number; activity: number; available: number }[];
		const setOpening = db.prepare(
			'INSERT INTO budget_openings (category_id, amount) VALUES (?, ?)'
		);
		let inCategories = 0;
		for (const h of history) {
			// What the category carried into the month: its balance at the end, less what
			// happened during it.
			const opening = h.available - h.assigned - h.activity;
			if (opening === 0 || h.id === rta) continue;
			setOpening.run(h.id, opening);
			inCategories += opening;
		}
		setOpening.run(rta, cashBefore(db, `${month}-01`) - inCategories);
		db.prepare(
			`INSERT INTO budget_assignments (month, category_id, amount)
			 SELECT month, category_id, assigned FROM ynab_plan_history
			 WHERE month >= ? AND assigned <> 0 AND category_id <> ?`
		).run(month, rta);
		db.prepare(`INSERT INTO settings (key, value) VALUES ('budget_start', ?)`).run(month);
	})();
}

export interface BudgetCategory {
	id: number;
	name: string;
	icon: string | null;
	kind: 'regular' | 'card_payment' | 'pot';
	hidden: boolean;
	assigned: Cents;
	activity: Cents;
	available: Cents;
	/** For a card payment category: what the card owes now (negative). */
	cardBalance: Cents | null;
	cardAccountId: number | null;
	target: TargetStatus | null;
	/** The part of this month's activity on credit cards (the rest is cash). */
	onCredit: Cents;
	/** A note that stays with the category. */
	note: string;
}

export interface BudgetGroup {
	id: number;
	name: string;
	icon: string | null;
	hidden: boolean;
	categories: BudgetCategory[];
	assigned: Cents;
	activity: Cents;
	available: Cents;
}

export interface MonthBudget {
	month: Month;
	start: Month;
	readyToAssign: Cents;
	readyToAssignId: number;
	groups: BudgetGroup[];
	/** Spending in budget accounts still without a category (in the inbox, usually). */
	uncategorised: { count: number; amount: Cents };
	/** Already assigned to months after this one. */
	assignedLater: Cents;
	/** This month's note. */
	note: string;
}

/** Per category and month: activity from transactions, start month onward. */
export function activityByMonth(db: DB, start: Month, through: Month) {
	const from = `${start}-01`;
	const to = `${addMonths(through, 1)}-01`;
	const rows = db
		.prepare(
			`-- Spending, income and the like, by category.
			 SELECT l.category_id AS id, substr(t.date, 1, 7) AS month, SUM(l.amount) AS amount
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 JOIN accounts a ON a.id = t.account_id
			 WHERE a.on_budget = 1 AND l.category_id IS NOT NULL AND t.date >= ? AND t.date < ?
			 GROUP BY 1, 2
			 UNION ALL
			 -- Spending on a card moves that much into its payment category.
			 SELECT pc.id, substr(t.date, 1, 7), -SUM(l.amount)
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 JOIN categories c ON c.id = l.category_id AND c.kind = 'regular'
			 JOIN categories pc ON pc.kind = 'card_payment' AND pc.account_id = t.account_id
			 WHERE t.date >= ? AND t.date < ?
			 GROUP BY 1, 2
			 UNION ALL
			 -- A bill paid from a shared pot moves your share of it into the pot's category.
			 SELECT pc.id, substr(t.date, 1, 7), -SUM(l.amount)
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 JOIN categories pc ON pc.kind = 'pot' AND pc.account_id = t.account_id
			 WHERE t.date >= ? AND t.date < ?
			 GROUP BY 1, 2
			 UNION ALL
			 -- Paying the card (or into the pot) from another budget account takes it back
			 -- out; taking money out of the pot puts it back.
			 SELECT pc.id, substr(t.date, 1, 7), -SUM(t.amount)
			 FROM transactions t
			 JOIN categories pc ON pc.kind IN ('card_payment', 'pot') AND pc.account_id = t.account_id
			 JOIN transactions peer ON peer.id = t.transfer_peer_id
			 JOIN accounts pa ON pa.id = peer.account_id AND pa.on_budget = 1
			 WHERE t.kind = 'transfer' AND t.date >= ? AND t.date < ?
			 GROUP BY 1, 2`
		)
		.all(from, to, from, to, from, to, from, to) as { id: number; month: Month; amount: number }[];
	const byCategory = new Map<number, Map<Month, number>>();
	for (const r of rows) {
		const m = byCategory.get(r.id) ?? new Map<Month, number>();
		m.set(r.month, (m.get(r.month) ?? 0) + r.amount);
		byCategory.set(r.id, m);
	}
	return byCategory;
}

export function monthBudget(db: DB, month: Month, today = todayIso()): MonthBudget {
	const start = budgetStart(db);
	if (!start) throw new Error('The budget has not started');
	if (month < start) throw new Error(`The budget starts in ${start}`);
	const rta = readyToAssignCategory(db);
	const thisMonth = monthOf(today);

	const openings = new Map(
		(
			db.prepare('SELECT category_id, amount FROM budget_openings').all() as {
				category_id: number;
				amount: number;
			}[]
		).map((o) => [o.category_id, o.amount])
	);
	const assignedThrough = new Map<number, number>();
	const assignedThisMonth = new Map<number, number>();
	let assignedEver = 0;
	let assignedLater = 0;
	for (const a of db.prepare('SELECT month, category_id, amount FROM budget_assignments').all() as {
		month: Month;
		category_id: number;
		amount: number;
	}[]) {
		if (a.month < start) continue;
		assignedEver += a.amount;
		if (a.month > month) {
			assignedLater += a.amount;
			continue;
		}
		assignedThrough.set(a.category_id, (assignedThrough.get(a.category_id) ?? 0) + a.amount);
		if (a.month === month) assignedThisMonth.set(a.category_id, a.amount);
	}
	const activity = activityByMonth(db, start, month);
	const activityThrough = (id: number) =>
		[...(activity.get(id)?.values() ?? [])].reduce((s, v) => s + v, 0);

	const cardBalances = new Map(
		(
			db
				.prepare(
					`SELECT c.id, COALESCE(SUM(t.amount), 0) AS balance FROM categories c
					 LEFT JOIN transactions t ON t.account_id = c.account_id AND t.date < ?
					 WHERE c.kind = 'card_payment' GROUP BY c.id`
				)
				.all(`${addMonths(month, 1)}-01`) as { id: number; balance: number }[]
		).map((r) => [r.id, r.balance])
	);

	const targets = loadTargets(db);
	const onCredit = new Map(
		(
			db
				.prepare(
					`SELECT l.category_id AS id, SUM(l.amount) AS amount FROM transaction_lines l
					 JOIN transactions t ON t.id = l.transaction_id
					 JOIN accounts a ON a.id = t.account_id
					 WHERE a.on_budget = 1 AND a.kind = 'credit' AND l.category_id IS NOT NULL
					   AND t.date >= ? AND t.date < ?
					 GROUP BY 1`
				)
				.all(`${month}-01`, `${addMonths(month, 1)}-01`) as { id: number; amount: number }[]
		).map((r) => [r.id, r.amount])
	);
	const notes = new Map(
		(
			db.prepare('SELECT category_id, note FROM category_notes').all() as {
				category_id: number;
				note: string;
			}[]
		).map((n) => [n.category_id, n.note])
	);
	const spentSince = db
		.prepare(
			`SELECT COALESCE(SUM(l.amount), 0) FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 JOIN accounts a ON a.id = t.account_id
			 WHERE l.category_id = ? AND a.on_budget = 1 AND t.date >= ? AND t.date < ?`
		)
		.pluck();

	// Every group, empty ones included (a new group starts empty), except the one that
	// holds Ready to Assign.
	const groups = new Map<number, BudgetGroup>(
		(
			db
				.prepare(
					`SELECT id, name, icon, hidden FROM category_groups g
					 WHERE NOT EXISTS (SELECT 1 FROM categories c
					                   WHERE c.group_id = g.id AND c.kind = 'ready_to_assign')
					 ORDER BY sort, id`
				)
				.all() as { id: number; name: string; icon: string | null; hidden: number }[]
		).map((g) => [
			g.id,
			{
				id: g.id,
				name: g.name,
				icon: g.icon,
				hidden: g.hidden === 1,
				categories: [],
				assigned: 0,
				activity: 0,
				available: 0
			}
		])
	);
	for (const c of db
		.prepare(
			`SELECT c.id, c.name, c.icon, c.kind, c.hidden, c.account_id, g.id AS group_id, g.name AS group_name, g.icon AS group_icon,
			        g.hidden AS group_hidden
			 FROM categories c JOIN category_groups g ON g.id = c.group_id
			 WHERE c.kind <> 'ready_to_assign'
			 ORDER BY g.sort, c.sort, c.id`
		)
		.all() as {
		id: number;
		name: string;
		icon: string | null;
		group_icon: string | null;
		kind: 'regular' | 'card_payment' | 'pot';
		hidden: number;
		account_id: number | null;
		group_id: number;
		group_name: string;
		group_hidden: number;
	}[]) {
		let g = groups.get(c.group_id);
		if (!g) {
			g = {
				id: c.group_id,
				name: c.group_name,
				icon: c.group_icon,
				hidden: c.group_hidden === 1,
				categories: [],
				assigned: 0,
				activity: 0,
				available: 0
			};
			groups.set(c.group_id, g);
		}
		const cat: BudgetCategory = {
			id: c.id,
			name: c.name,
			icon: c.icon,
			kind: c.kind,
			hidden: c.hidden === 1 || c.group_hidden === 1,
			assigned: assignedThisMonth.get(c.id) ?? 0,
			activity: activity.get(c.id)?.get(month) ?? 0,
			available:
				(openings.get(c.id) ?? 0) + (assignedThrough.get(c.id) ?? 0) + activityThrough(c.id),
			cardBalance: c.kind === 'card_payment' ? (cardBalances.get(c.id) ?? 0) : null,
			cardAccountId: c.account_id,
			target: null,
			onCredit: onCredit.get(c.id) ?? 0,
			note: notes.get(c.id) ?? ''
		};
		const t = targets.get(c.id);
		if (t) {
			let spent = 0;
			if (savesUp(t)) {
				const net = spentSince.get(
					c.id,
					cycleStart(t, month) ?? `${start}-01`,
					`${addMonths(month, 1)}-01`
				) as number;
				spent = Math.max(0, -net);
			}
			cat.target = targetStatus(t, month, cat.assigned, cat.available, cat.activity, spent);
			// In a month still to come, money from the months before it hasn't been spent yet,
			// so it would look like more than needed when it isn't.
			if (month > thisMonth) cat.target.extra = 0;
		}
		g.categories.push(cat);
		g.assigned += cat.assigned;
		g.activity += cat.activity;
		g.available += cat.available;
	}

	const uncategorised = db
		.prepare(
			`SELECT COUNT(*) AS count, COALESCE(SUM(l.amount), 0) AS amount
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 JOIN accounts a ON a.id = t.account_id
			 WHERE a.on_budget = 1 AND l.category_id IS NULL AND t.date >= ? AND t.date < ?`
		)
		.get(`${start}-01`, `${addMonths(month, 1)}-01`) as { count: number; amount: number };

	return {
		month,
		start,
		readyToAssign: (openings.get(rta) ?? 0) + activityThrough(rta) - assignedEver,
		readyToAssignId: rta,
		groups: [...groups.values()],
		uncategorised,
		assignedLater,
		note:
			(db.prepare('SELECT note FROM month_notes WHERE month = ?').pluck().get(month) as
				string | undefined) ?? ''
	};
}

function assertCanAssign(db: DB, month: Month, categoryId: number) {
	const start = budgetStart(db);
	if (!start || month < start) throw new Error(`Can't assign before the budget starts`);
	const kind = db.prepare('SELECT kind FROM categories WHERE id = ?').pluck().get(categoryId);
	if (kind !== 'regular' && kind !== 'card_payment' && kind !== 'pot')
		throw new Error(`Category ${categoryId} can't be assigned to`);
}

const assignedOf = (db: DB, month: Month, categoryId: number): Cents =>
	(db
		.prepare('SELECT amount FROM budget_assignments WHERE month = ? AND category_id = ?')
		.pluck()
		.get(month, categoryId) as number | undefined) ?? 0;

/** Set what's assigned to a category this month. */
export function setAssigned(db: DB, month: Month, categoryId: number, amount: Cents) {
	assertCanAssign(db, month, categoryId);
	if (amount === 0)
		db.prepare('DELETE FROM budget_assignments WHERE month = ? AND category_id = ?').run(
			month,
			categoryId
		);
	else
		db.prepare(
			`INSERT INTO budget_assignments (month, category_id, amount) VALUES (?, ?, ?)
			 ON CONFLICT (month, category_id) DO UPDATE SET amount = excluded.amount`
		).run(month, categoryId, amount);
}

/**
 * Move money between two categories this month, or to or from Ready to Assign. It's the
 * same as lowering one Assigned and raising the other.
 */
export function moveMoney(db: DB, month: Month, from: number, to: number, amount: Cents) {
	if (amount <= 0) throw new Error('Move a positive amount');
	if (from === to) return;
	db.transaction(() => {
		const rta = readyToAssignCategory(db);
		if (from !== rta) setAssigned(db, month, from, assignedOf(db, month, from) - amount);
		if (to !== rta) setAssigned(db, month, to, assignedOf(db, month, to) + amount);
	})();
}

export function setCategoryNote(db: DB, categoryId: number, note: string) {
	const n = note.trim();
	if (n)
		db.prepare(
			'INSERT INTO category_notes (category_id, note) VALUES (?, ?) ON CONFLICT (category_id) DO UPDATE SET note = excluded.note'
		).run(categoryId, n);
	else db.prepare('DELETE FROM category_notes WHERE category_id = ?').run(categoryId);
}

export function setMonthNote(db: DB, month: Month, note: string) {
	const n = note.trim();
	if (n)
		db.prepare(
			'INSERT INTO month_notes (month, note) VALUES (?, ?) ON CONFLICT (month) DO UPDATE SET note = excluded.note'
		).run(month, n);
	else db.prepare('DELETE FROM month_notes WHERE month = ?').run(month);
}
