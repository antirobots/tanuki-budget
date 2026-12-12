/** What you can do to a transaction in the inbox (DESIGN.md D6). */
import { formatMoney, splitShare, type Cents } from '../../money.ts';
import type { DB } from '../db/index.ts';
import {
	kindFor,
	linkAsTransfer,
	removeTransaction,
	TRANSFER_DAYS,
	type AccountRow
} from './importer.ts';
import { PayeeSuggester } from './payees.ts';

interface Txn {
	id: number;
	account_id: number;
	date: string;
	source: string;
	transfer_peer_id: number | null;
	amount: number;
	kind: string;
	partner_share: number;
	bank_payee: string | null;
	bank_ref: string | null;
	duplicate_of: number | null;
	on_budget: number;
	role: string | null;
	partner_share_pct: number | null;
}

function load(db: DB, id: number): Txn {
	const t = db
		.prepare(
			`SELECT t.*, a.on_budget, a.role, a.partner_share_pct
			 FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.id = ?`
		)
		.get(id) as Txn | undefined;
	if (!t) throw new Error(`No transaction ${id}`);
	return t;
}

/** Give a regular transaction a single category for your whole part of it. */
function setCategory(db: DB, t: Txn, categoryId: number | null) {
	db.prepare('DELETE FROM transaction_lines WHERE transaction_id = ?').run(t.id);
	db.prepare(
		'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
	).run(t.id, categoryId, t.amount - t.partner_share);
}

/** Spending and income have a category; so does a payment from a budget account into a
 * tracking account (a loan). Other transfers and the partner's money don't. */
function hasCategoryLine(db: DB, t: Txn): boolean {
	if (t.kind === 'regular') return true;
	return (
		t.kind === 'transfer' &&
		!!db.prepare('SELECT 1 FROM transaction_lines WHERE transaction_id = ?').get(t.id)
	);
}

export class NeedsCategory extends Error {}

/**
 * Spending or income in a budget account without a category (or with no category at all),
 * for `t` joined to its account `a`.
 */
export const MISSING_CATEGORY = `a.on_budget = 1 AND (
	EXISTS (SELECT 1 FROM transaction_lines l WHERE l.transaction_id = t.id AND l.category_id IS NULL)
	OR (t.kind = 'regular' AND NOT EXISTS (SELECT 1 FROM transaction_lines l WHERE l.transaction_id = t.id)))`;

/** In a budget account, with part of it still not given a category. */
function needsCategory(db: DB, id: number): boolean {
	return !!db
		.prepare(
			`SELECT 1 FROM transactions t JOIN accounts a ON a.id = t.account_id
			 WHERE t.id = ? AND ${MISSING_CATEGORY}`
		)
		.get(id);
}

/** Change payee and/or category without approving. */
export function editTransaction(
	db: DB,
	id: number,
	edits: { payee?: string; categoryId?: number | null; memo?: string }
) {
	db.transaction(() => {
		const t = load(db, id);
		if (edits.memo !== undefined)
			db.prepare('UPDATE transactions SET memo = ? WHERE id = ?').run(edits.memo.trim(), id);
		if (edits.payee !== undefined && edits.payee.trim())
			db.prepare('UPDATE transactions SET payee = ? WHERE id = ?').run(edits.payee.trim(), id);
		if (edits.categoryId !== undefined && t.on_budget && hasCategoryLine(db, t))
			setCategory(db, t, edits.categoryId);
	})();
}

/** Approve one transaction, optionally with edits. A name you chose is remembered. */
export function approve(
	db: DB,
	id: number,
	edits: { payee?: string; categoryId?: number | null; memo?: string } = {}
) {
	db.transaction(() => {
		editTransaction(db, id, edits);
		const t = load(db, id);
		if (needsCategory(db, id))
			throw new NeedsCategory("Choose a category first: until then it isn't in your budget.");
		db.prepare(
			'UPDATE transactions SET approved = 1, review = NULL, duplicate_of = NULL WHERE id = ?'
		).run(id);
		const payee = db.prepare('SELECT payee FROM transactions WHERE id = ?').pluck().get(id);
		if (t.kind === 'regular' && t.bank_payee)
			new PayeeSuggester(db).learn(t.bank_payee, payee as string, true);
		// Approving one side of a transfer approves the other, once it has what it needs.
		if (t.kind === 'transfer' && t.transfer_peer_id && !needsCategory(db, t.transfer_peer_id))
			db.prepare(
				'UPDATE transactions SET approved = 1, review = NULL, duplicate_of = NULL WHERE id = ?'
			).run(t.transfer_peer_id);
	})();
}

/**
 * The ids "Approve all ready" would approve: Tanuki is confident (no review reason) and,
 * for spending in a budget account, a category is filled in.
 */
export function readyIds(db: DB): number[] {
	return db
		.prepare(
			`SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id
			 WHERE t.approved = 0 AND t.review IS NULL AND NOT (${MISSING_CATEGORY})
			 ORDER BY t.date, t.id`
		)
		.pluck()
		.all() as number[];
}

export function approveReady(db: DB): number {
	const ids = readyIds(db);
	db.transaction(() => {
		for (const id of ids) approve(db, id);
	})();
	return ids.length;
}

export type SplitChoice = 'default' | 'mine' | 'theirs' | { partnerPct: number };

/** Change how a transaction on a split account or pot is shared (the share chip). */
export function setSplit(db: DB, id: number, choice: SplitChoice) {
	db.transaction(() => {
		const t = load(db, id);
		if (!t.role || t.kind !== 'regular') throw new Error('Not a shared transaction');
		const pct =
			choice === 'default'
				? (t.partner_share_pct ?? 50)
				: choice === 'mine'
					? 0
					: choice === 'theirs'
						? 100
						: choice.partnerPct;
		const share = splitShare(t.amount, pct).partner;
		db.prepare('UPDATE transactions SET partner_share = ? WHERE id = ?').run(share, id);
		if (!t.on_budget) return;
		// Your part is what the lines add up to. A single line simply follows; several lines
		// keep their proportions, any leftover cent going to the last one.
		const lines = db
			.prepare(
				`SELECT category_id AS categoryId, amount FROM transaction_lines
				 WHERE transaction_id = ? ORDER BY id`
			)
			.all(id) as LineInput[];
		const before = t.amount - t.partner_share;
		const after = t.amount - share;
		if (lines.length <= 1 || before === 0) {
			setCategory(db, { ...t, partner_share: share }, lines[0]?.categoryId ?? null);
			return;
		}
		let left = after;
		writeLines(
			db,
			id,
			lines.map((l, i) => {
				const amount = i === lines.length - 1 ? left : Math.round((l.amount * after) / before);
				left -= amount;
				return { ...l, amount };
			})
		);
	})();
}

export interface LineInput {
	categoryId: number | null;
	amount: Cents;
}

function writeLines(db: DB, id: number, lines: LineInput[]) {
	db.prepare('DELETE FROM transaction_lines WHERE transaction_id = ?').run(id);
	const insert = db.prepare(
		'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
	);
	for (const l of lines) insert.run(id, l.categoryId, l.amount);
}

export class LinesDontAddUp extends Error {}

/**
 * Spread a transaction over several categories. The parts must add up to your share of it:
 * the whole amount, less the partner's share on a split account.
 */
export function setLines(db: DB, id: number, lines: LineInput[]) {
	db.transaction(() => {
		const t = load(db, id);
		if (t.kind !== 'regular' || !t.on_budget)
			throw new Error('Only spending in a budget account has categories');
		const yours = t.amount - t.partner_share;
		const total = lines.reduce((sum, l) => sum + l.amount, 0);
		if (!lines.length || total !== yours)
			throw new LinesDontAddUp(
				`The parts add up to ${formatMoney(Math.abs(total))}, not ${formatMoney(Math.abs(yours))}.`
			);
		writeLines(db, id, lines);
	})();
}

/**
 * Answer "is this the same as that earlier transaction?". Same: the new row goes and the
 * earlier one takes over the bank's reference. Different: keep both.
 */
export function resolveDuplicate(db: DB, id: number, same: boolean) {
	db.transaction(() => {
		const t = load(db, id);
		if (!t.duplicate_of) return;
		if (same) {
			const other = load(db, t.duplicate_of);
			removeTransaction(db, id);
			if (!other.bank_ref)
				db.prepare('UPDATE transactions SET bank_ref = ?, bank_payee = ? WHERE id = ?').run(
					t.bank_ref,
					t.bank_payee,
					other.id
				);
			return;
		}
		const hasCategory = db
			.prepare(
				'SELECT 1 FROM transaction_lines WHERE transaction_id = ? AND category_id IS NOT NULL'
			)
			.get(id);
		db.prepare('UPDATE transactions SET duplicate_of = NULL, review = ? WHERE id = ?').run(
			t.kind !== 'regular' || hasCategory ? null : 'new_payee',
			id
		);
	})();
}

/**
 * Say a transaction is money moved to or from another of your accounts. If that account
 * already has the other side (same amount the other way, a few days apart) the two are
 * joined; otherwise Tanuki adds the other side, which a later download of that account
 * links to instead of adding again.
 */
export function makeTransfer(db: DB, id: number, otherAccountId: number) {
	db.transaction(() => {
		const t = load(db, id);
		if (t.kind === 'transfer') throw new Error('Already a transfer');
		if (t.account_id === otherAccountId) throw new Error('Pick a different account');
		const existing = db
			.prepare(
				`SELECT id FROM transactions
				 WHERE account_id = ? AND amount = ? AND transfer_peer_id IS NULL AND kind <> 'transfer'
				   AND ABS(julianday(date) - julianday(?)) <= ${TRANSFER_DAYS}
				 ORDER BY ABS(julianday(date) - julianday(?)), approved, id LIMIT 1`
			)
			.pluck()
			.get(otherAccountId, -t.amount, t.date, t.date) as number | undefined;
		const peer =
			existing ??
			Number(
				db
					.prepare(
						`INSERT INTO transactions (account_id, date, amount, cleared, kind, source, approved)
						 VALUES (?, ?, ?, 'uncleared', 'regular', 'manual', 1)`
					)
					.run(otherAccountId, t.date, -t.amount).lastInsertRowid
			);
		linkAsTransfer(db, id, peer);
	})();
}

/**
 * "Not a transfer": both sides go back to being ordinary transactions waiting in the
 * inbox. A side Tanuki added itself (no bank behind it) is removed.
 */
export function undoTransfer(db: DB, id: number) {
	db.transaction(() => {
		const t = load(db, id);
		if (t.kind !== 'transfer') return;
		const suggester = new PayeeSuggester(db);
		const sides = [t, ...(t.transfer_peer_id ? [load(db, t.transfer_peer_id)] : [])];
		for (const s of sides)
			db.prepare('UPDATE transactions SET transfer_peer_id = NULL WHERE id = ?').run(s.id);
		for (const s of sides) {
			if (s.id !== t.id && s.source === 'manual' && !s.bank_ref) {
				removeTransaction(db, s.id);
				continue;
			}
			const account = db
				.prepare('SELECT * FROM accounts WHERE id = ?')
				.get(s.account_id) as AccountRow;
			const k = kindFor(account, s.amount);
			const payee = s.bank_payee ? suggester.name(s.bank_payee).payee : '';
			db.prepare(
				`UPDATE transactions SET kind = ?, person_id = ?, partner_share = ?, payee = ?,
				   approved = 0, review = ? WHERE id = ?`
			).run(
				k.kind,
				k.personId,
				k.partnerShare,
				payee,
				k.kind === 'regular' ? 'new_payee' : null,
				s.id
			);
			db.prepare('DELETE FROM transaction_lines WHERE transaction_id = ?').run(s.id);
			if (k.kind === 'regular' && account.on_budget)
				db.prepare(
					'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, NULL, ?)'
				).run(s.id, s.amount - k.partnerShare);
		}
	})();
}
