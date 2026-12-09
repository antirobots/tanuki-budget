/**
 * Search (DESIGN.md, Next ideas): every transaction, in every account (closed ones too), by
 * payee, bank text, memo or category, or by amount, within an optional date range.
 *
 * Everything typed must match: each word somewhere in the text, each amount the amount (either
 * sign). A bare number matches the amount or text containing it; `>500`, `<20`, `>=`, `<=`
 * compare the amount; `$42` is only ever an amount.
 */
import type { Cents } from '../money.ts';
import type { DB } from './db/index.ts';
import { transactionRows, type InboxRow } from './inbox/queries.ts';

/** One thing typed: a word, or an amount (`42.10`, `>500`). */
export type Term =
	| { word: string }
	/** `#trip`: transactions with that tag (spaces in its name written as dashes or left out). */
	| { tag: string }
	| {
			op: '=' | '>' | '<' | '>=' | '<=';
			/** Compared with the size of the amount, either sign. */
			cents: Cents;
			/** A bare number can also be part of a name ("Route 66"): the text it can match. */
			orText: string | null;
	  };

export interface Found {
	rows: InboxRow[];
	/** How many matched in all (the rows may be fewer). */
	count: number;
	/** The sum of every match's amount. */
	total: Cents;
}

const AMOUNT = /^(>=|<=|>|<)?(\$)?(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{1,2}))?$/;

export function parseQuery(text: string): Term[] {
	const terms: Term[] = [];
	for (const token of text.trim().toLowerCase().split(/\s+/).filter(Boolean)) {
		if (token.startsWith('#') && token.length > 1) {
			terms.push({ tag: token.slice(1) });
			continue;
		}
		const m = AMOUNT.exec(token);
		if (m && (m[3] || m[4])) {
			const whole = Number((m[3] ?? '0').replace(/,/g, ''));
			const cents = whole * 100 + Number((m[4] ?? '0').padEnd(2, '0'));
			const op = (m[1] ?? '=') as '=';
			terms.push({ op, cents, orText: op === '=' && !m[2] ? token : null });
		} else if (!/^(>=|<=|>|<|\$)$/.test(token)) terms.push({ word: token });
	}
	return terms;
}

/** Payee, bank text, memo, category and tag names, in lower case, for `t`. */
const TEXT = `(LOWER(t.payee) || ' ' || LOWER(COALESCE(t.bank_payee, '')) || ' ' || LOWER(t.memo) || ' ' ||
	COALESCE((SELECT GROUP_CONCAT(LOWER(c.name), ' ') FROM transaction_lines l
	          JOIN categories c ON c.id = l.category_id WHERE l.transaction_id = t.id), '') || ' ' ||
	COALESCE((SELECT GROUP_CONCAT(LOWER(g.name), ' ') FROM transaction_tags tt
	          JOIN tags g ON g.id = tt.tag_id WHERE tt.transaction_id = t.id), ''))`;

/** A tag name squashed for `#tag`: lower case, without spaces or dashes. */
const SQUASHED_TAG = `REPLACE(REPLACE(LOWER(g.name), ' ', ''), '-', '')`;

export interface Range {
	from?: string;
	to?: string;
}

function where(terms: Term[], range: Range) {
	const parts: string[] = [];
	const params: unknown[] = [];
	for (const t of terms) {
		if ('tag' in t) {
			parts.push(`EXISTS (SELECT 1 FROM transaction_tags tt JOIN tags g ON g.id = tt.tag_id
			            WHERE tt.transaction_id = t.id AND ${SQUASHED_TAG} = ?)`);
			params.push(t.tag.replace(/[\s-]/g, ''));
		} else if ('word' in t) {
			parts.push(`INSTR(${TEXT}, ?) > 0`);
			params.push(t.word);
		} else if (t.orText) {
			parts.push(`(ABS(t.amount) = ? OR INSTR(${TEXT}, ?) > 0)`);
			params.push(t.cents, t.orText);
		} else {
			parts.push(`ABS(t.amount) ${t.op} ?`);
			params.push(t.cents);
		}
	}
	if (range.from) {
		parts.push('t.date >= ?');
		params.push(range.from);
	}
	if (range.to) {
		parts.push('t.date <= ?');
		params.push(range.to);
	}
	return { where: parts.length ? parts.join(' AND ') : '1', params };
}

/** Nothing to look for: no words, no amounts and no dates. */
export function isEmpty(terms: Term[], range: Range = {}) {
	return !terms.length && !range.from && !range.to;
}

export function search(db: DB, text: string, range: Range = {}, limit = 200): Found {
	const terms = parseQuery(text);
	if (isEmpty(terms, range)) return { rows: [], count: 0, total: 0 };
	const w = where(terms, range);
	const sum = db
		.prepare(
			`SELECT COUNT(*) AS count, COALESCE(SUM(t.amount), 0) AS total FROM transactions t WHERE ${w.where}`
		)
		.get(...w.params) as { count: number; total: number };
	const rows = transactionRows(db, { ...w, limit, offset: 0 });
	return { rows, count: sum.count, total: sum.total };
}

/** Which page of its account (newest first, `pageSize` a page) a transaction is on. */
export function pageOf(
	db: DB,
	txnId: number,
	pageSize: number
): { accountId: number; page: number } | null {
	const t = db.prepare('SELECT account_id, date FROM transactions WHERE id = ?').get(txnId) as
		{ account_id: number; date: string } | undefined;
	if (!t) return null;
	const ahead = db
		.prepare(
			`SELECT COUNT(*) FROM transactions WHERE account_id = ? AND (date > ? OR (date = ? AND id > ?))`
		)
		.pluck()
		.get(t.account_id, t.date, t.date, txnId) as number;
	return { accountId: t.account_id, page: Math.floor(ahead / pageSize) + 1 };
}
