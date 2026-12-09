/**
 * Tags (DESIGN.md "Tags"): names on whole transactions, to total things that cut across
 * categories. Totals are money in and out at your part; transfers can carry a tag but don't
 * count; every account counts, budget or tracking.
 */
import type { Cents } from '../money.ts';
import type { DB } from './db/index.ts';

export interface Tag {
	id: number;
	name: string;
}

export class TagProblem extends Error {}

const MAX_NAME = 40;

export function listTags(db: DB): Tag[] {
	return db.prepare('SELECT id, name FROM tags ORDER BY name COLLATE NOCASE').all() as Tag[];
}

function cleanName(name: string): string {
	const n = name.trim().replace(/\s+/g, ' ').replace(/^#/, '').trim();
	if (!n) throw new TagProblem('Enter a tag.');
	if (n.length > MAX_NAME) throw new TagProblem(`Keep a tag to ${MAX_NAME} letters.`);
	return n;
}

/** The tag with this name (any case), made if there isn't one. */
export function tagNamed(db: DB, name: string): number {
	const n = cleanName(name);
	const id = db.prepare('SELECT id FROM tags WHERE name = ?').pluck().get(n) as number | undefined;
	return id ?? Number(db.prepare('INSERT INTO tags (name) VALUES (?)').run(n).lastInsertRowid);
}

/** Each transaction's tags, by name. Transactions without tags aren't in the map. */
export function tagsOf(db: DB, txnIds: number[]): Map<number, Tag[]> {
	const out = new Map<number, Tag[]>();
	if (!txnIds.length) return out;
	const rows = db
		.prepare(
			`SELECT tt.transaction_id AS txn, g.id, g.name
			 FROM transaction_tags tt JOIN tags g ON g.id = tt.tag_id
			 WHERE tt.transaction_id IN (SELECT value FROM json_each(?))
			 ORDER BY g.name COLLATE NOCASE`
		)
		.all(JSON.stringify(txnIds)) as { txn: number; id: number; name: string }[];
	for (const r of rows) {
		const list = out.get(r.txn) ?? [];
		list.push({ id: r.id, name: r.name });
		out.set(r.txn, list);
	}
	return out;
}

/** Put a tag (by name) on transactions. Returns how many weren't tagged with it already. */
export function addTag(db: DB, txnIds: number[], name: string): number {
	return db.transaction(() => {
		const tag = tagNamed(db, name);
		const put = db.prepare(
			`INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id)
			 SELECT id, ? FROM transactions WHERE id = ?`
		);
		return txnIds.reduce((n, id) => n + put.run(tag, id).changes, 0);
	})();
}

/** Take a tag off transactions. Returns how many had it. */
export function removeTag(db: DB, txnIds: number[], tagId: number): number {
	return db
		.prepare(
			`DELETE FROM transaction_tags
			 WHERE tag_id = ? AND transaction_id IN (SELECT value FROM json_each(?))`
		)
		.run(tagId, JSON.stringify(txnIds)).changes;
}

export function renameTag(db: DB, tagId: number, name: string) {
	const n = cleanName(name);
	const other = db.prepare('SELECT id FROM tags WHERE name = ? AND id <> ?').pluck().get(n, tagId);
	if (other !== undefined)
		throw new TagProblem(`There's already a tag called ${n}. Merge instead.`);
	db.prepare('UPDATE tags SET name = ? WHERE id = ?').run(n, tagId);
}

/** Move a tag's transactions (and payee rules) to another tag, then drop it. */
export function mergeTag(db: DB, fromId: number, intoId: number) {
	if (fromId === intoId) return;
	db.transaction(() => {
		db.prepare(
			`INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id)
			 SELECT transaction_id, ? FROM transaction_tags WHERE tag_id = ?`
		).run(intoId, fromId);
		db.prepare(
			`INSERT OR IGNORE INTO payee_rule_tags (rule_id, tag_id)
			 SELECT rule_id, ? FROM payee_rule_tags WHERE tag_id = ?`
		).run(intoId, fromId);
		deleteTag(db, fromId);
	})();
}

/** Delete a tag: it comes off its transactions; the transactions stay. */
export function deleteTag(db: DB, tagId: number) {
	db.prepare('DELETE FROM tags WHERE id = ?').run(tagId);
}

export interface TagTotal extends Tag {
	/** Money in (sales, income, refunds), your part. */
	in: Cents;
	/** Money out, your part, as a positive amount. */
	out: Cents;
	net: Cents;
	count: number;
	first: string | null;
	last: string | null;
}

/** Dates from `from` up to, not including, `to` (both YYYY-MM-DD). */
export interface DateRange {
	from: string;
	to: string;
}

const inRange = (range?: DateRange) =>
	range
		? { sql: 'AND t.date >= ? AND t.date < ?', args: [range.from, range.to] }
		: { sql: '', args: [] };

/** Every tag used (in the range, if given) with its totals, the biggest first. */
export function tagTotals(db: DB, range?: DateRange): TagTotal[] {
	const r = inRange(range);
	return (
		db
			.prepare(
				`SELECT g.id, g.name,
				        COALESCE(SUM(CASE WHEN t.amount - t.partner_share > 0 THEN t.amount - t.partner_share END), 0) AS "in",
				        -COALESCE(SUM(CASE WHEN t.amount - t.partner_share < 0 THEN t.amount - t.partner_share END), 0) AS out,
				        COUNT(*) AS count, MIN(t.date) AS first, MAX(t.date) AS last
				 FROM tags g
				 JOIN transaction_tags tt ON tt.tag_id = g.id
				 JOIN transactions t ON t.id = tt.transaction_id AND t.kind = 'regular'
				 WHERE 1 ${r.sql}
				 GROUP BY g.id`
			)
			.all(...r.args) as Omit<TagTotal, 'net'>[]
	)
		.map((t) => ({ ...t, out: t.out || 0, net: t.in - t.out }))
		.sort((x, y) => y.in + y.out - (x.in + x.out) || x.name.localeCompare(y.name));
}

/** Tags not used yet (or not in the range) aren't in tagTotals: these are, with zeros. */
export function unusedTags(db: DB): Tag[] {
	return db
		.prepare(
			`SELECT g.id, g.name FROM tags g
			 WHERE NOT EXISTS (SELECT 1 FROM transaction_tags tt JOIN transactions t ON t.id = tt.transaction_id
			                   WHERE tt.tag_id = g.id AND t.kind = 'regular')
			 ORDER BY g.name COLLATE NOCASE`
		)
		.all() as Tag[];
}

export interface TaggedRow {
	transactionId: number;
	date: string;
	payee: string;
	accountName: string;
	accountId: number;
	/** Your part, signed: money out is negative. */
	amount: Cents;
	category: string;
	kind: string;
}

/** A tag's transactions (in the range, if given), newest first. */
export function taggedTransactions(
	db: DB,
	tagId: number,
	range?: DateRange,
	limit = 500
): TaggedRow[] {
	const r = inRange(range);
	return db
		.prepare(
			`SELECT t.id AS transactionId, t.date, t.payee, a.name AS accountName, a.id AS accountId,
			        t.amount - t.partner_share AS amount, t.kind,
			        COALESCE((SELECT GROUP_CONCAT(c.name, ', ') FROM transaction_lines l
			                  JOIN categories c ON c.id = l.category_id WHERE l.transaction_id = t.id), '') AS category
			 FROM transaction_tags tt
			 JOIN transactions t ON t.id = tt.transaction_id
			 JOIN accounts a ON a.id = t.account_id
			 WHERE tt.tag_id = ? ${r.sql}
			 ORDER BY t.date DESC, t.id DESC LIMIT ?`
		)
		.all(tagId, ...r.args, limit) as TaggedRow[];
}
