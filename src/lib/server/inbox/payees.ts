/**
 * Turning a bank's description ("AMZN Mktp CA*5988J12D2 TORONTO") into the payee name you
 * use ("Amazon") and that payee's usual category. Everything is learned from your own
 * history; nothing about particular merchants is built in.
 */
import type { DB } from '../db/index.ts';
import { ruleFor } from './rules.ts';

/** Card processors put their own short prefix before '*': "SQ *CAFE", "DD/DOORDASH…". */
const PROCESSOR_PREFIX_MAX = 3;

/**
 * A stable key for a bank description: lower case, reference codes and store numbers
 * removed, first three words. Two charges at the same merchant should give the same key.
 */
export function payeeKey(raw: string): string {
	let s = raw.toLowerCase().trim();
	const star = s.indexOf('*');
	if (star >= 0) {
		const before = s.slice(0, star).trim();
		s = before.length <= PROCESSOR_PREFIX_MAX ? s.slice(star + 1) : before;
	}
	const words = s
		.replace(/[^a-z0-9.&'\s]/g, ' ')
		.split(/\s+/)
		.map((w) => w.replace(/^[.']+|[.']+$/g, ''))
		.filter((w) => w && !/\d/.test(w));
	const key = words.slice(0, 3).join(' ');
	// Nothing meaningful left ("IC_7M.X6W_06" → "ic"): the whole description is the key.
	return words.some((w) => w.length >= 3) ? key : raw.toLowerCase().trim();
}

const norm = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();

/** The shorter of two descriptions must be at least this long to count as inside the other. */
const CONTAINED_MIN = 8;

/**
 * Whether two bank descriptions are the same payee, though worded differently by a bank's
 * download and a bank connection (DESIGN.md "SimpleFIN sync"): the same key, or one inside
 * the other as whole words ("PREAUTHORIZED DEBIT GYM CO SPRINGFIELD ON" contains
 * "GYM CO SPRINGFIELD ON"; "GAS12345 MAIN STREET SPRINGFIELD, ON" contains
 * "GAS12345 MAIN STREET").
 */
export function sameDescription(a: string, b: string): boolean {
	if (payeeKey(a) === payeeKey(b)) return true;
	return contains(norm(a), norm(b)) || contains(norm(b), norm(a));
}

function contains(outer: string, inner: string): boolean {
	return (
		inner.length >= CONTAINED_MIN &&
		// A word, or a reference code of several parts ("IC_7M.X6W_06"): not just "a 1".
		(/[a-z]{3}/.test(inner) || inner.split(' ').length >= 3) &&
		` ${outer} `.includes(` ${inner} `)
	);
}

/** "WHOLE FOODS MARKET SPRINGFIELD" → "Whole Foods Market Springfield" */
export function tidyName(raw: string): string {
	let text = raw;
	const star = text.indexOf('*');
	if (star >= 0) {
		const before = text.slice(0, star).trim();
		text = before.length <= PROCESSOR_PREFIX_MAX ? text.slice(star + 1) : before;
	}
	const cleaned = text
		.replace(/\s+/g, ' ')
		.split(' ')
		// Drop store numbers ("#22", "1045") and reference codes ("P4863CE35F", or after a
		// '*' as in "CA*5988J12D2"); keep names that merely contain a digit ("7-Eleven").
		.filter(
			(w) =>
				!/^#?\d+$/.test(w) &&
				!(/^[a-z0-9]+$/i.test(w) && /\d/.test(w) && /[a-z]/i.test(w) && w.length >= 6)
		)
		.join(' ')
		.trim();
	const base = cleaned || raw.trim();
	if (base !== base.toUpperCase()) return base;
	return base.toLowerCase().replace(/(^|[\s/&-])([a-z])/g, (_, p, c) => p + c.toUpperCase());
}

export interface Suggestion {
	payee: string;
	categoryId: number | null;
	/** Safe to approve without looking (DESIGN.md D6). */
	confident: boolean;
}

const MIN_HISTORY = 2;
const AGREEMENT = 0.8;
const HISTORY_SIZE = 10;

export class PayeeSuggester {
	private known: { name: string; n: string }[];
	/** Bank descriptions already seen, newest first, with the payee they became. */
	private described: { n: string; payee: string }[] | undefined;

	constructor(private db: DB) {
		this.known = (
			db
				.prepare(
					`SELECT DISTINCT payee FROM transactions
					 WHERE kind = 'regular' AND payee <> '' AND approved = 1`
				)
				.pluck()
				.all() as string[]
		)
			.map((name) => ({ name, n: norm(name) }))
			.filter((p) => p.n.length >= 4);
	}

	/** The name you'd use for this bank description, and whether it's been seen before. */
	name(raw: string): { payee: string; seen: boolean } {
		const alias = this.db
			.prepare('SELECT payee FROM payee_aliases WHERE key = ?')
			.pluck()
			.get(payeeKey(raw)) as string | undefined;
		if (alias) return { payee: alias, seen: true };

		// The same description worded differently (a bank connection vs a download): the
		// payee the closest one became. The longest overlap wins, then the most recent.
		const n = norm(raw);
		let close: string | null = null;
		let overlap = 0;
		for (const d of this.descriptions()) {
			const inner = Math.min(d.n.length, n.length);
			if (inner > overlap && (contains(n, d.n) || contains(d.n, n))) {
				close = d.payee;
				overlap = inner;
			}
		}
		if (close) return { payee: close, seen: true };

		// A payee you already use whose name starts the description: "Costco" for
		// "COSTCO WHOLESALE W100 SPRINGFIELD". Longest match wins.
		let best: string | null = null;
		let bestLen = 0;
		for (const p of this.known) {
			if ((n === p.n || n.startsWith(p.n + ' ')) && p.n.length > bestLen) {
				best = p.name;
				bestLen = p.n.length;
			}
		}
		if (best) return { payee: best, seen: true };
		return { payee: tidyName(raw), seen: false };
	}

	private descriptions() {
		if (!this.described) {
			const seen = new Set<string>();
			this.described = [];
			for (const r of this.db
				.prepare(
					`SELECT bank_payee, payee FROM transactions
					 WHERE kind = 'regular' AND approved = 1 AND bank_payee IS NOT NULL AND payee <> ''
					 ORDER BY date DESC, id DESC`
				)
				.all() as { bank_payee: string; payee: string }[]) {
				const n = norm(r.bank_payee);
				if (seen.has(n)) continue;
				seen.add(n);
				this.described.push({ n, payee: r.payee });
			}
		}
		return this.described;
	}

	/**
	 * The category this payee usually gets. A bill that recurs at the same amount (the
	 * gym's monthly fee) is judged on those charges alone; otherwise on the payee's most
	 * recent single-category transactions.
	 */
	category(payee: string, amount?: number): { categoryId: number | null; confident: boolean } {
		const recent = (sameAmount: boolean) =>
			this.db
				.prepare(
					`SELECT MIN(l.category_id) AS c FROM transactions t
					 JOIN transaction_lines l ON l.transaction_id = t.id
					 WHERE t.payee = ? AND t.kind = 'regular' AND t.approved = 1
					   ${sameAmount ? 'AND t.amount = ?' : ''}
					 GROUP BY t.id HAVING COUNT(*) = 1 AND MIN(l.category_id) IS NOT NULL
					 ORDER BY t.date DESC, t.id DESC LIMIT ?`
				)
				.pluck()
				.all(...(sameAmount ? [payee, amount, HISTORY_SIZE] : [payee, HISTORY_SIZE])) as number[];

		if (amount !== undefined) {
			const same = recent(true);
			if (same.length >= MIN_HISTORY && same.every((c) => c === same[0]))
				return { categoryId: same[0], confident: true };
		}
		const all = recent(false);
		if (!all.length) return { categoryId: null, confident: false };
		const counts = new Map<number, number>();
		for (const c of all) counts.set(c, (counts.get(c) ?? 0) + 1);
		const [top, n] = [...counts].sort((a, b) => b[1] - a[1])[0];
		return {
			categoryId: top,
			confident: all.length >= MIN_HISTORY && n / all.length >= AGREEMENT
		};
	}

	suggest(raw: string, amount?: number): Suggestion {
		// A payee rule always wins: by its bank text, or by the name worked out.
		const byText = ruleFor(this.db, raw, null);
		const { payee, seen } = byText ? { payee: byText.payee, seen: true } : this.name(raw);
		const rule = byText ?? ruleFor(this.db, null, payee);
		if (rule?.categoryId != null) return { payee, categoryId: rule.categoryId, confident: true };
		const { categoryId, confident } = this.category(payee, amount);
		return { payee, categoryId, confident: seen && confident };
	}

	/** Remember a name. `overwrite` when a person chose it; not when inferred. */
	learn(raw: string, payee: string, overwrite: boolean) {
		const key = payeeKey(raw);
		if (!key || !payee) return;
		this.db
			.prepare(
				overwrite
					? 'INSERT INTO payee_aliases (key, payee) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET payee = excluded.payee'
					: 'INSERT INTO payee_aliases (key, payee) VALUES (?, ?) ON CONFLICT(key) DO NOTHING'
			)
			.run(key, payee);
	}
}
