/**
 * Shared pots (DESIGN.md D4): a joint account that pays shared bills.
 *
 * - A pot works like a card's payment category. Each pot has a category of its own (kind
 *   'pot'). A bill paid from the pot charges your category your planning share and moves
 *   that much into the pot's category; your transfers into the pot take it out again, and
 *   money you take back out of the pot puts it back. What the category holds is Owed to
 *   the pot; below zero, you're ahead.
 * - The pot's balance isn't in Ready to Assign (budget.ts leaves pots out of cash), and
 *   the partner's deposits change nothing in your budget.
 * - Whatever is in the pot when the budget starts belongs to the pot: Owed starts at $0.
 */
import { splitShare, type Cents } from '../money.ts';
import {
	addMonths,
	budgetStart,
	monthBudget,
	monthOf,
	moveMoney,
	type Month
} from './budget/budget.ts';
import type { DB } from './db/index.ts';

export class PotProblem extends Error {}

export const POT_GROUP = 'Shared pots';

/** Give every pot account its category, in a "Shared pots" group after the card payments. */
export function ensurePotCategories(db: DB) {
	const pots = db
		.prepare(
			`SELECT a.id, a.name FROM accounts a
			 WHERE a.role = 'pot'
			   AND NOT EXISTS (SELECT 1 FROM categories c WHERE c.kind = 'pot' AND c.account_id = a.id)`
		)
		.all() as { id: number; name: string }[];
	if (!pots.length) return;
	let group = db.prepare('SELECT id FROM category_groups WHERE name = ?').pluck().get(POT_GROUP) as
		number | undefined;
	if (group === undefined) {
		// Right after the group holding card payments (or Ready to Assign), so it sits with them.
		const after =
			(db
				.prepare(
					`SELECT MAX(g.sort) FROM category_groups g JOIN categories c ON c.group_id = g.id
					 WHERE c.kind IN ('card_payment', 'ready_to_assign')`
				)
				.pluck()
				.get() as number | null) ?? -1;
		db.prepare('UPDATE category_groups SET sort = sort + 1 WHERE sort > ?').run(after);
		group = Number(
			db
				.prepare('INSERT INTO category_groups (name, hidden, sort) VALUES (?, 0, ?)')
				.run(POT_GROUP, after + 1).lastInsertRowid
		);
	}
	const insert = db.prepare(
		`INSERT INTO categories (group_id, name, kind, account_id, sort)
		 VALUES (?, ?, 'pot', ?, (SELECT COALESCE(MAX(sort), -1) + 1 FROM categories WHERE group_id = ?))`
	);
	for (const p of pots) insert.run(group, p.name, p.id, group);
}

/**
 * Charge only your planning share of the pot's existing bills (for an account that just
 * became a pot, or history imported before pots were planned). Bills already shared, or
 * with no amount, are left alone.
 */
export function sharePotBills(db: DB) {
	const bills = db
		.prepare(
			`SELECT t.id, t.amount, a.partner_share_pct AS pct FROM transactions t
			 JOIN accounts a ON a.id = t.account_id
			 WHERE a.role = 'pot' AND t.kind = 'regular' AND t.partner_share = 0 AND t.amount <> 0`
		)
		.all() as { id: number; amount: number; pct: number | null }[];
	const linesOf = db.prepare(
		'SELECT id, amount FROM transaction_lines WHERE transaction_id = ? ORDER BY id'
	);
	const setLine = db.prepare('UPDATE transaction_lines SET amount = ? WHERE id = ?');
	const setShare = db.prepare('UPDATE transactions SET partner_share = ? WHERE id = ?');
	for (const b of bills) {
		const share = splitShare(b.amount, b.pct ?? 50).partner;
		if (share === 0) continue;
		setShare.run(share, b.id);
		const yours = b.amount - share;
		const lines = linesOf.all(b.id) as { id: number; amount: number }[];
		let left = yours;
		lines.forEach((l, i) => {
			const amount = i === lines.length - 1 ? left : Math.round((l.amount * yours) / b.amount);
			left -= amount;
			setLine.run(amount, l.id);
		});
	}
	db.prepare(
		`UPDATE scheduled_transactions SET partner_share = (
		   SELECT CASE WHEN scheduled_transactions.amount < 0
		     THEN -CAST(-scheduled_transactions.amount * a.partner_share_pct / 100 AS INTEGER)
		     ELSE CAST(scheduled_transactions.amount * a.partner_share_pct / 100 AS INTEGER) END
		   FROM accounts a WHERE a.id = scheduled_transactions.account_id)
		 WHERE partner_share = 0 AND amount < 0
		   AND account_id IN (SELECT id FROM accounts WHERE role = 'pot')`
	).run();
}

/**
 * For a budget that started before its pots were planned: the money that was in each pot
 * when the budget started belonged to the pot, not to Ready to Assign.
 */
export function takePotMoneyOutOfStart(db: DB) {
	const start = budgetStart(db);
	if (!start) return;
	const inPots = db
		.prepare(
			`SELECT COALESCE(SUM(t.amount), 0) FROM transactions t JOIN accounts a ON a.id = t.account_id
			 WHERE a.role = 'pot' AND a.on_budget = 1 AND a.kind NOT IN ('credit', 'loan') AND t.date < ?`
		)
		.pluck()
		.get(`${start}-01`) as number;
	db.prepare(
		`UPDATE budget_openings SET amount = amount - ?
		 WHERE category_id = (SELECT id FROM categories WHERE kind = 'ready_to_assign' ORDER BY id LIMIT 1)`
	).run(inPots);
}

export interface PotBill {
	id: number;
	date: string;
	payee: string;
	amount: Cents;
	/** Your part of it (what your categories were charged). */
	yours: Cents;
}

export interface PotSummary {
	accountId: number;
	categoryId: number;
	partnerName: string;
	/** Your planning share, as a percentage. */
	yourPct: number;
	month: Month;
	/** Owed to the pot (positive), or how far ahead you are (negative). Null before the budget starts. */
	owed: Cents | null;
	/** Prompt once Owed passes this; null for never. */
	prompt: Cents | null;
	/** This month's bills. */
	bills: PotBill[];
	/** Money put in, this month and since the budget started (or ever, without a budget). */
	contributions: { name: string; isYou: boolean; month: Cents; sinceStart: Cents }[];
	since: string | null;
}

function potAccount(db: DB, accountId: number) {
	const a = db
		.prepare(
			`SELECT a.id, a.partner_share_pct AS pct, a.pot_prompt AS prompt, p.name AS partner,
			        c.id AS category
			 FROM accounts a JOIN people p ON p.id = a.partner_id
			 LEFT JOIN categories c ON c.kind = 'pot' AND c.account_id = a.id
			 WHERE a.id = ? AND a.role = 'pot'`
		)
		.get(accountId) as
		| {
				id: number;
				pct: number | null;
				prompt: number | null;
				partner: string;
				category: number | null;
		  }
		| undefined;
	if (!a) throw new PotProblem('That account isn’t a shared pot.');
	if (a.category === null) throw new PotProblem('This pot has no category yet.');
	return { ...a, category: a.category };
}

/** What you owe the pot in a month (its category's Available then). */
function owedIn(db: DB, categoryId: number, month: Month): Cents | null {
	const start = budgetStart(db);
	if (!start || month < start) return null;
	for (const g of monthBudget(db, month).groups)
		for (const c of g.categories) if (c.id === categoryId) return c.available;
	return null;
}

export function potSummary(db: DB, accountId: number, today: string): PotSummary {
	const a = potAccount(db, accountId);
	const month = monthOf(today);
	const from = `${month}-01`;
	const to = `${addMonths(month, 1)}-01`;
	const start = budgetStart(db);
	const since = start ? `${start}-01` : null;

	const bills = (
		db
			.prepare(
				`SELECT id, date, payee, amount, amount - partner_share AS yours FROM transactions
				 WHERE account_id = ? AND kind = 'regular' AND amount < 0 AND date >= ? AND date < ?
				 ORDER BY date, id`
			)
			.all(accountId, from, to) as PotBill[]
	).map((b) => ({ ...b }));

	const put = db.prepare(
		`SELECT COALESCE(SUM(CASE WHEN date >= @from AND date < @to THEN amount ELSE 0 END), 0) AS month,
		        COALESCE(SUM(amount), 0) AS since
		 FROM transactions WHERE account_id = @id AND kind = @kind AND date >= @since`
	);
	const yours = put.get({ id: accountId, kind: 'transfer', from, to, since: since ?? '' }) as {
		month: number;
		since: number;
	};
	const theirs = put.get({
		id: accountId,
		kind: 'partner_contribution',
		from,
		to,
		since: since ?? ''
	}) as { month: number; since: number };
	const self =
		(db.prepare('SELECT name FROM people WHERE is_self = 1').pluck().get() as string) ?? 'You';

	return {
		accountId,
		categoryId: a.category,
		partnerName: a.partner,
		yourPct: 100 - (a.pct ?? 50),
		month,
		owed: owedIn(db, a.category, month),
		prompt: a.prompt,
		bills,
		contributions: [
			{ name: self, isYou: true, month: yours.month, sinceStart: yours.since },
			{ name: a.partner, isYou: false, month: theirs.month, sinceStart: theirs.since }
		],
		since
	};
}

/** Set the amount past which Owed to the pot gets a gentle prompt (null: never). */
export function setPotPrompt(db: DB, accountId: number, amount: Cents | null) {
	potAccount(db, accountId);
	if (amount !== null && amount <= 0)
		throw new PotProblem('Use an amount above zero, or leave it blank.');
	db.prepare('UPDATE accounts SET pot_prompt = ? WHERE id = ?').run(amount, accountId);
}

/** "They covered it": what you owe the pot goes back to Ready to Assign this month. */
export function releaseOwed(db: DB, accountId: number, today: string): Cents {
	const a = potAccount(db, accountId);
	const month = monthOf(today);
	const owed = owedIn(db, a.category, month);
	if (owed === null) throw new PotProblem('The budget hasn’t started yet.');
	if (owed <= 0) throw new PotProblem('You don’t owe the pot anything right now.');
	const rta = db
		.prepare(`SELECT id FROM categories WHERE kind = 'ready_to_assign' ORDER BY id LIMIT 1`)
		.pluck()
		.get() as number;
	moveMoney(db, month, a.category, rta, owed);
	return owed;
}

/** "Sam's pot: you owe $40.00", shown under each pot in the sidebar. */
export function potLines(db: DB, today: string) {
	const out: { accountId: number; owed: Cents; overPrompt: boolean }[] = [];
	for (const id of db
		.prepare(`SELECT id FROM accounts WHERE role = 'pot' AND closed = 0`)
		.pluck()
		.all() as number[]) {
		try {
			const s = potSummary(db, id, today);
			if (s.owed !== null && s.owed !== 0)
				out.push({
					accountId: id,
					owed: s.owed,
					overPrompt: s.prompt !== null && s.owed > s.prompt
				});
		} catch (e) {
			if (!(e instanceof PotProblem)) throw e;
		}
	}
	return out;
}
