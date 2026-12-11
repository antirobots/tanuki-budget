/** Read models for the inbox screen. */
import type { Cents } from '../../money.ts';
import { tagsOf, type Tag } from '../tags.ts';
import { payeeKey, subscriptionStates } from '../subscriptions.ts';
import { todayIso } from '../../format.ts';
import type { DB } from '../db/index.ts';
import { MISSING_CATEGORY, readyIds } from './actions.ts';

export interface InboxRow {
	id: number;
	date: string;
	payee: string;
	bankPayee: string | null;
	memo: string;
	amount: Cents;
	kind: string;
	pending: boolean;
	/** Checked against the bank's balance: locked. */
	reconciled: boolean;
	partnerShare: Cents;
	review: 'new_payee' | 'possible_duplicate' | null;
	ready: boolean;
	accountId: number;
	accountName: string;
	onBudget: boolean;
	shared: { partnerName: string; defaultPct: number } | null;
	partnerName: string | null;
	categoryId: number | null;
	lineCount: number;
	/** Your part of the amount, by category. One line unless it's been split. */
	lines: { categoryId: number | null; amount: Cents; categoryName: string | null }[];
	/** The category's name, marked when hidden: hidden categories aren't in the picker. */
	categoryName: string | null;
	transferAccount: string | null;
	duplicate: { date: string; payee: string; amount: Cents } | null;
	/** False while it's waiting in the inbox. */
	approved: boolean;
	/** The account's balance after it (only when asked for, on account pages). */
	runningBalance: Cents | null;
	tags: Tag[];
	/** An ordinary charge's place in the subscriptions: marked by hand, found, or neither. */
	subscription: 'flagged' | 'found' | null;
}

/**
 * What the inbox shows (for `t` joined to its account `a`): everything not yet approved,
 * and anything in a budget account still without a category, approved or not, so the
 * budget's "needs a category" always leads somewhere.
 */
const IN_INBOX = `(t.approved = 0 OR (${MISSING_CATEGORY}))`;

export function inboxRows(db: DB): InboxRow[] {
	return transactionRows(db, { where: IN_INBOX, params: [] });
}

/** One account's transactions, newest first, a page at a time, with the running balance. */
export function accountRows(
	db: DB,
	accountId: number,
	{ limit, offset }: { limit: number; offset: number }
): { rows: InboxRow[]; total: number } {
	const total = db
		.prepare('SELECT COUNT(*) FROM transactions WHERE account_id = ?')
		.pluck()
		.get(accountId) as number;
	const rows = transactionRows(db, {
		where: 't.account_id = ?',
		params: [accountId],
		limit,
		offset,
		runningFor: accountId
	});
	return { rows, total };
}

export function transactionRows(
	db: DB,
	q: { where: string; params: unknown[]; limit?: number; offset?: number; runningFor?: number }
): InboxRow[] {
	const ready = new Set(readyIds(db));
	const running = q.runningFor
		? `(SELECT SUM(r.amount) FROM transactions r WHERE r.account_id = t.account_id
		    AND (r.date < t.date OR (r.date = t.date AND r.id <= t.id)))`
		: 'NULL';
	const linesOf = db.prepare(
		`SELECT l.category_id AS categoryId, l.amount,
		        c.name || CASE WHEN c.hidden = 1 THEN ' (hidden)' ELSE '' END AS categoryName
		 FROM transaction_lines l LEFT JOIN categories c ON c.id = l.category_id
		 WHERE l.transaction_id = ? ORDER BY l.id`
	);
	const rows = (
		db
			.prepare(
				`SELECT t.*, a.name AS account_name, a.on_budget, a.role, a.partner_share_pct,
				        pp.name AS account_partner, person.name AS person_name,
				        (SELECT MIN(category_id) FROM transaction_lines l WHERE l.transaction_id = t.id) AS category_id,
				        (SELECT COUNT(*) FROM transaction_lines l WHERE l.transaction_id = t.id) AS line_count,
				        pa.name AS transfer_account,
				        d.date AS dup_date, d.payee AS dup_payee, d.amount AS dup_amount,
				        ${running} AS running
				 FROM transactions t
				 JOIN accounts a ON a.id = t.account_id
				 LEFT JOIN people pp ON pp.id = a.partner_id
				 LEFT JOIN people person ON person.id = t.person_id
				 LEFT JOIN transactions peer ON peer.id = t.transfer_peer_id
				 LEFT JOIN accounts pa ON pa.id = peer.account_id
				 LEFT JOIN transactions d ON d.id = t.duplicate_of
				 WHERE ${q.where}
				 ORDER BY t.date DESC, t.id DESC
				 ${q.limit !== undefined ? `LIMIT ${Number(q.limit)} OFFSET ${Number(q.offset ?? 0)}` : ''}`
			)
			.all(...q.params) as Record<string, unknown>[]
	).map((r) => {
		const lines = linesOf.all(r.id) as InboxRow['lines'];
		return {
			id: r.id as number,
			date: r.date as string,
			payee: r.payee as string,
			bankPayee: r.bank_payee as string | null,
			memo: r.memo as string,
			amount: r.amount as number,
			kind: r.kind as string,
			pending: r.cleared === 'uncleared',
			reconciled: r.cleared === 'reconciled',
			partnerShare: r.partner_share as number,
			review: r.review as InboxRow['review'],
			ready: ready.has(r.id as number),
			accountId: r.account_id as number,
			accountName: r.account_name as string,
			onBudget: r.on_budget === 1,
			shared:
				(r.role === 'split' || r.role === 'pot') && r.kind === 'regular'
					? {
							partnerName: r.account_partner as string,
							defaultPct: (r.partner_share_pct as number) ?? 50
						}
					: null,
			partnerName: r.person_name as string | null,
			categoryId: r.category_id as number | null,
			categoryName: lines.find((l) => l.categoryId === r.category_id)?.categoryName ?? null,
			lineCount: r.line_count as number,
			lines,
			transferAccount: r.transfer_account as string | null,
			duplicate:
				r.dup_date != null
					? {
							date: r.dup_date as string,
							payee: r.dup_payee as string,
							amount: r.dup_amount as number
						}
					: null,
			approved: r.approved === 1,
			runningBalance: (r.running as number | null) ?? null,
			tags: [] as Tag[],
			subscription: null as InboxRow['subscription']
		};
	});
	const tags = tagsOf(
		db,
		rows.map((r) => r.id)
	);
	for (const r of rows) r.tags = tags.get(r.id) ?? [];
	// Only charges can be subscriptions; the finder runs once for all of them.
	const charges = rows.filter((r) => r.kind === 'regular' && r.amount < 0 && r.payee.trim());
	if (charges.length) {
		const states = subscriptionStates(db, todayIso());
		for (const r of charges) r.subscription = states.get(payeeKey(r.payee)) ?? null;
	}
	return rows;
}

export function inboxCount(db: DB): number {
	return db
		.prepare(
			`SELECT COUNT(*) FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE ${IN_INBOX}`
		)
		.pluck()
		.get() as number;
}

export interface CategoryGroup {
	name: string;
	icon: string | null;
	categories: { id: number; name: string; icon: string | null }[];
}

/** Categories you can pick for spending or income, by group. */
export function categoryOptions(db: DB): CategoryGroup[] {
	const rows = db
		.prepare(
			`SELECT c.id, c.name, c.icon, g.name AS grp, g.icon AS grp_icon FROM categories c
			 JOIN category_groups g ON g.id = c.group_id
			 WHERE c.hidden = 0 AND g.hidden = 0 AND c.kind IN ('regular', 'ready_to_assign')
			 ORDER BY c.kind = 'ready_to_assign' DESC, g.sort, c.sort`
		)
		.all() as {
		id: number;
		name: string;
		icon: string | null;
		grp: string;
		grp_icon: string | null;
	}[];
	const groups: CategoryGroup[] = [];
	for (const r of rows) {
		let g = groups.at(-1);
		if (!g || g.name !== r.grp)
			groups.push((g = { name: r.grp, icon: r.grp_icon, categories: [] }));
		g.categories.push({ id: r.id, name: r.name, icon: r.icon });
	}
	return groups;
}

export interface ImportFileSummary {
	id: number;
	filename: string;
	status: 'needs_account' | 'imported' | 'failed';
	accountRef: string | null;
	accountName: string | null;
	accountId: number | null;
	/** When the upload happened (from its batch name). */
	uploadedAt: string;
	added: number;
	matched: number;
	skipped: number;
	balance: { bank: Cents; tanuki: Cents; asOf: string; ok: boolean } | null;
	error: string | null;
}

/**
 * Files still waiting for an account, plus the most recent upload's results while
 * they still say something: a file that couldn't be read, a balance that doesn't match
 * the bank, or an account with rows still in the inbox. Once everything it brought in
 * is dealt with, the receipt goes away by itself.
 */
export function importStatus(db: DB): ImportFileSummary[] {
	const stillWaiting = db.prepare(
		`SELECT 1 FROM transactions t JOIN accounts a ON a.id = t.account_id
		 WHERE t.account_id = ? AND ${IN_INBOX} LIMIT 1`
	);
	const files = (
		db
			.prepare(
				`SELECT f.*, a.name AS account_name FROM import_files f
				 LEFT JOIN accounts a ON a.id = f.account_id
				 WHERE f.status = 'needs_account'
				    OR f.batch = (SELECT batch FROM import_files ORDER BY id DESC LIMIT 1)
				 ORDER BY f.id`
			)
			.all() as Record<string, unknown>[]
	).map(fileSummary);
	const worthShowing = (f: ImportFileSummary) =>
		f.status !== 'imported' ||
		(f.balance != null && !f.balance.ok) ||
		(f.accountId != null && !!stillWaiting.get(f.accountId));
	const results = files.filter((f) => f.status !== 'needs_account');
	if (results.some(worthShowing)) return files;
	return files.filter((f) => f.status === 'needs_account');
}

/** The results of one upload. */
export function batchResults(db: DB, batch: string): ImportFileSummary[] {
	return (
		db
			.prepare(
				`SELECT f.*, a.name AS account_name FROM import_files f
				 LEFT JOIN accounts a ON a.id = f.account_id WHERE f.batch = ? ORDER BY f.id`
			)
			.all(batch) as Record<string, unknown>[]
	).map(fileSummary);
}

function fileSummary(f: Record<string, unknown>): ImportFileSummary {
	return {
		id: f.id as number,
		filename: f.filename as string,
		status: f.status as ImportFileSummary['status'],
		accountRef: f.account_ref as string | null,
		accountName: f.account_name as string | null,
		accountId: f.account_id as number | null,
		uploadedAt: String(f.batch).split('Z-')[0] + 'Z',
		added: f.added as number,
		matched: f.matched as number,
		skipped: f.skipped as number,
		balance:
			f.bank_balance != null
				? {
						bank: f.bank_balance as number,
						tanuki: f.tanuki_balance as number,
						asOf: f.balance_as_of as string,
						ok: f.balance_ok === 1
					}
				: null,
		error: f.error as string | null
	};
}

/** Forget the results of past uploads once you've seen them. */
export function dismissImportResults(db: DB) {
	db.prepare(`DELETE FROM import_files WHERE status <> 'needs_account'`).run();
}
