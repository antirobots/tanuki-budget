/**
 * The health check (DESIGN.md, Next ideas): does everything add up? It only speaks up when
 * something is off, says what in plain words, and offers a fix where a safe one exists.
 *
 * Checks, for the current month:
 * - Your own cash (budget accounts that aren't cards or a shared pot) equals Ready to Assign
 *   + everything Available + what's already assigned to later months.
 * - Each card payment category holds your share of what the card owes: all of it, or on a
 *   split account, what's left once the partner's part is taken off.
 * - Each category's Activity equals the transactions behind it.
 * - Nothing in a budget account is dated after today.
 */
import type { DB } from '../db/index.ts';
import { formatMoney } from '../../money.ts';
import { categoryActivity } from './activity.ts';
import { addMonths, budgetStart, monthBudget, monthOf, moveMoney, type Month } from './budget.ts';
import { partnerBalance } from '../ledger.ts';

type Cents = number;

/** Differences smaller than this are rounding (odd cents), not a problem. */
const TOLERANCE = 100;

export interface HealthIssue {
	/** Names the issue and its amount, so a dismissed one comes back if the amount changes. */
	key: string;
	title: string;
	detail: string;
	/** A safe one-tap fix, when there is one. */
	fix: { label: string } | null;
	link: { href: string; text: string } | null;
}

interface Internal extends HealthIssue {
	apply?: (db: DB) => void;
}

const DISMISSED = 'health_dismissed';

function dismissedKeys(db: DB): Set<string> {
	const raw = db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(DISMISSED) as
		string | undefined;
	try {
		return new Set(raw ? (JSON.parse(raw) as string[]) : []);
	} catch {
		return new Set();
	}
}

function check(db: DB, today: string): Internal[] {
	const start = budgetStart(db);
	if (!start) return [];
	let month: Month = monthOf(today);
	if (month < start) month = start;
	const b = monthBudget(db, month, today);
	const cats = b.groups.flatMap((g) => g.categories);
	const issues: Internal[] = [];

	// 1. Your own cash is all accounted for.
	const cash = db
		.prepare(
			`SELECT COALESCE(SUM(t.amount), 0) FROM transactions t JOIN accounts a ON a.id = t.account_id
			 WHERE a.on_budget = 1 AND a.kind <> 'credit' AND COALESCE(a.role, '') <> 'pot' AND t.date < ?`
		)
		.pluck()
		// Through the end of the month, as the budget counts it.
		.get(`${addMonths(month, 1)}-01`) as Cents;
	const available = cats.reduce((s, c) => s + c.available, 0);
	const planned = b.readyToAssign + available + b.assignedLater;
	if (Math.abs(cash - planned) >= TOLERANCE)
		issues.push({
			key: `cash:${cash - planned}`,
			title: `The budget is ${formatMoney(Math.abs(cash - planned))} ${cash > planned ? 'short of' : 'more than'} the money in your accounts`,
			detail: `Your accounts hold ${formatMoney(cash)}; Ready to Assign, everything Available and money assigned to later months come to ${formatMoney(planned)}. They should be the same. This isn't something you caused: it's a problem in Tanuki's sums. Nothing is lost, and the transactions are untouched.`,
			fix: null,
			link: null
		});

	// 2. Card payment categories hold your share of the card.
	const splitPartner = new Map(
		(
			db
				.prepare(
					`SELECT id, partner_id FROM accounts WHERE role = 'split' AND partner_id IS NOT NULL`
				)
				.all() as { id: number; partner_id: string }[]
		).map((a) => [a.id, a.partner_id])
	);
	const partnerName = (id: string) =>
		db.prepare('SELECT name FROM people WHERE id = ?').pluck().get(id) as string;
	// Cards that share a partner are checked together: the partner's balance covers them all.
	const groups = new Map<string, typeof cats>();
	for (const c of cats.filter((c) => c.kind === 'card_payment' && c.cardAccountId !== null)) {
		const partner = splitPartner.get(c.cardAccountId!);
		const k = partner ? `p:${partner}` : `c:${c.id}`;
		groups.set(k, [...(groups.get(k) ?? []), c]);
	}
	for (const [k, group] of groups) {
		const owes = group.reduce((s, c) => s - (c.cardBalance ?? 0), 0);
		const held = group.reduce((s, c) => s + c.available, 0);
		if (owes <= 0 && held === 0) continue;
		const partner = k.startsWith('p:') ? k.slice(2) : null;
		const partnerOwes = partner ? partnerBalance(db, partner, today) : 0;
		// Before the partner's balance starts, their part isn't known.
		if (partnerOwes === null) continue;
		const yours = owes - partnerOwes;
		const diff = held - yours;
		if (Math.abs(diff) < TOLERANCE) continue;
		const name = group.map((c) => c.name).join(' and ');
		const owedWords = partner
			? `The card owes ${formatMoney(owes)}; ${partnerName(partner)} owes ${formatMoney(partnerOwes)} of that, so your share is ${formatMoney(yours)}.`
			: `The card owes ${formatMoney(owes)}.`;
		const shareWords = partner ? 'your share of what the card owes' : 'what the card owes';
		const issue: Internal = {
			key: `card:${group.map((c) => c.id).join('+')}:${diff}`,
			title:
				diff > 0
					? `${name} holds ${formatMoney(diff)} more than ${shareWords}`
					: `${name} holds ${formatMoney(-diff)} less than ${shareWords}`,
			detail:
				`It holds ${formatMoney(held)}. ${owedWords} ` +
				(diff > 0
					? 'The extra is money set aside that the card payment won’t need.'
					: 'Paying the card in full would take more than is set aside for it.'),
			fix: null,
			link: null
		};
		// One category to move money in or out of (on a shared partner with two cards, the
		// one holding the most).
		const target = [...group].sort((a, c) => c.available - a.available)[0];
		if (diff > 0 && target.available >= diff) {
			issue.fix = { label: `Move ${formatMoney(diff)} to Ready to Assign` };
			issue.apply = (d) => moveMoney(d, month, target.id, b.readyToAssignId, diff);
		} else if (diff < 0 && b.readyToAssign >= -diff) {
			issue.fix = { label: `Cover ${formatMoney(-diff)} from Ready to Assign` };
			issue.apply = (d) => moveMoney(d, month, b.readyToAssignId, target.id, -diff);
		} else if (diff < 0) {
			issue.detail += ' Assign more to it, or move money to it from another category.';
		}
		issues.push(issue);
	}

	// 3. Activity matches the transactions behind it.
	const wrong = cats.filter(
		(c) => categoryActivity(db, c.id, month).reduce((s, i) => s + i.amount, 0) !== c.activity
	);
	if (wrong.length)
		issues.push({
			key: `activity:${wrong.map((c) => c.id).join('+')}`,
			title: `Activity doesn't match its transactions in ${wrong.length === 1 ? wrong[0].name : `${wrong.length} categories`}`,
			detail: `${wrong.map((c) => c.name).join(', ')}: the Activity shown isn't what the listed transactions add up to. This is a problem in Tanuki's sums, not something you did.`,
			fix: null,
			link: null
		});

	// 4. Nothing dated in the future.
	const future = db
		.prepare(
			`SELECT t.id, t.account_id, t.date, t.payee, t.amount FROM transactions t
			 JOIN accounts a ON a.id = t.account_id
			 WHERE a.on_budget = 1 AND t.date > ? ORDER BY t.date`
		)
		.all(today) as {
		id: number;
		account_id: number;
		date: string;
		payee: string;
		amount: number;
	}[];
	if (future.length) {
		const f = future[0];
		issues.push({
			key: `future:${future.map((t) => t.id).join('+')}`,
			title:
				future.length === 1
					? `A transaction is dated in the future (${f.date})`
					: `${future.length} transactions are dated in the future`,
			detail: `${future
				.slice(0, 3)
				.map((t) => `${t.payee || 'No payee'} ${formatMoney(t.amount)} on ${t.date}`)
				.join(
					'; '
				)}${future.length > 3 ? '; …' : ''}. Budgets count them in their month, so check the date is right.`,
			fix: null,
			link: { href: `/accounts/${f.account_id}`, text: 'Open the account' }
		});
	}
	return issues;
}

/** What's off right now, leaving out what you chose to leave as it is. */
export function healthCheck(db: DB, today: string): HealthIssue[] {
	const dismissed = dismissedKeys(db);
	return check(db, today)
		.filter((i) => !dismissed.has(i.key))
		.map(({ apply: _, ...i }) => i);
}

export class HealthProblem extends Error {}

/** Apply an issue's fix, worked out again now so a stale page can't move the wrong amount. */
export function fixIssue(db: DB, key: string, today: string) {
	const issue = check(db, today).find((i) => i.key === key);
	if (!issue?.apply) throw new HealthProblem('That has already changed. Have another look.');
	issue.apply(db);
}

/** Leave an issue as it is: it stays hidden until its amount changes. */
export function dismissIssue(db: DB, key: string, today: string) {
	// Only keep keys that are still current, so the list doesn't grow forever.
	const current = new Set(check(db, today).map((i) => i.key));
	const keep = [...dismissedKeys(db)].filter((k) => current.has(k));
	if (current.has(key)) keep.push(key);
	db.prepare(
		`INSERT INTO settings (key, value) VALUES (?, ?)
		 ON CONFLICT (key) DO UPDATE SET value = excluded.value`
	).run(DISMISSED, JSON.stringify(keep));
}
