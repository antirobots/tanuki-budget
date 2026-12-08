/**
 * What makes up a category's Activity in a month, one entry per transaction, so the
 * entries always add up to the Activity figure (they mirror activityByMonth in
 * budget.ts):
 *
 * - its own transactions in budget accounts (your part, on a split card);
 * - for a card payment category: spending on that card in other categories, moving in;
 * - for a shared pot's category: your part of bills paid from the pot, moving in;
 * - for either: payments onto the card (or into the pot) from your budget accounts.
 */
import type { Cents } from '../../money.ts';
import type { DB } from '../db/index.ts';
import { addMonths, type Month } from './budget.ts';

export interface ActivityItem {
	transactionId: number;
	date: string;
	payee: string;
	accountId: number;
	accountName: string;
	amount: Cents;
	/** Why it counts here when it isn't the category's own: "Groceries on the card". */
	via: string | null;
	approved: boolean;
}

export function categoryActivity(db: DB, categoryId: number, month: Month): ActivityItem[] {
	const from = `${month}-01`;
	const to = `${addMonths(month, 1)}-01`;
	const c = db.prepare('SELECT kind, account_id FROM categories WHERE id = ?').get(categoryId) as
		{ kind: string; account_id: number | null } | undefined;
	if (!c) return [];
	const cols = `t.id AS transactionId, t.date, t.payee, a.id AS accountId, a.name AS accountName,
	              t.approved`;
	type Row = Omit<ActivityItem, 'approved' | 'via'> & { approved: number; via: string | null };
	const rows: Row[] = db
		.prepare(
			`SELECT ${cols}, SUM(l.amount) AS amount, NULL AS via
			 FROM transaction_lines l
			 JOIN transactions t ON t.id = l.transaction_id
			 JOIN accounts a ON a.id = t.account_id
			 WHERE l.category_id = ? AND a.on_budget = 1 AND t.date >= ? AND t.date < ?
			 GROUP BY t.id`
		)
		.all(categoryId, from, to) as Row[];

	if (c.account_id && (c.kind === 'card_payment' || c.kind === 'pot')) {
		rows.push(
			...(db
				.prepare(
					`SELECT ${cols}, -SUM(l.amount) AS amount,
					        COALESCE(GROUP_CONCAT(DISTINCT lc.name), 'Uncategorised') AS via
					 FROM transaction_lines l
					 JOIN transactions t ON t.id = l.transaction_id
					 JOIN accounts a ON a.id = t.account_id
					 LEFT JOIN categories lc ON lc.id = l.category_id
					 WHERE t.account_id = ? AND t.date >= ? AND t.date < ?
					   AND (? = 'pot' OR lc.kind = 'regular')
					 GROUP BY t.id`
				)
				.all(c.account_id, from, to, c.kind) as Row[]),
			...(db
				.prepare(
					`SELECT ${cols}, -t.amount AS amount, 'payment' AS via
					 FROM transactions t
					 JOIN accounts a ON a.id = t.account_id
					 JOIN transactions peer ON peer.id = t.transfer_peer_id
					 JOIN accounts pa ON pa.id = peer.account_id AND pa.on_budget = 1
					 WHERE t.account_id = ? AND t.kind = 'transfer' AND t.date >= ? AND t.date < ?`
				)
				.all(c.account_id, from, to) as Row[])
		);
	}
	return rows
		.filter((r) => r.amount !== 0)
		.map((r) => ({ ...r, approved: r.approved === 1 }))
		.sort((x, y) =>
			x.date < y.date ? 1 : x.date > y.date ? -1 : y.transactionId - x.transactionId
		);
}

/** Every category's entries for the month, for the budget screen. */
export function monthActivity(db: DB, month: Month): Record<number, ActivityItem[]> {
	const out: Record<number, ActivityItem[]> = {};
	for (const id of db
		.prepare(`SELECT id FROM categories WHERE kind <> 'ready_to_assign'`)
		.pluck()
		.all() as number[]) {
		const items = categoryActivity(db, id, month);
		if (items.length) out[id] = items;
	}
	return out;
}
