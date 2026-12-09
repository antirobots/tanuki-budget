/**
 * Payee rules (DESIGN.md, Next ideas): you pin a payee to a category, and optionally say
 * what bank text means that payee. A rule always wins over what Tanuki learned from your
 * history. Downloads that match are filled in and ready to approve; making a rule can also
 * fill in the ones already waiting in the Inbox. Approved transactions aren't changed.
 */
import type { DB } from '../db/index.ts';
import { tagNamed, TagProblem, type Tag } from '../tags.ts';

export interface PayeeRule {
	id: number;
	payee: string;
	/** Bank text that means this payee (any part of it, any case); blank: by name only. */
	match: string;
	categoryId: number | null;
	categoryName: string | null;
	/** Tags put on the downloads it matches. */
	tags: Tag[];
}

export class RuleProblem extends Error {}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export function listRules(db: DB): PayeeRule[] {
	const tags = new Map<number, Tag[]>();
	for (const t of db
		.prepare(
			`SELECT rt.rule_id AS rule, g.id, g.name FROM payee_rule_tags rt
			 JOIN tags g ON g.id = rt.tag_id ORDER BY g.name COLLATE NOCASE`
		)
		.all() as { rule: number; id: number; name: string }[])
		tags.set(t.rule, [...(tags.get(t.rule) ?? []), { id: t.id, name: t.name }]);
	return (
		db
			.prepare(
				`SELECT r.id, r.payee, r.match, r.category_id AS categoryId, c.name AS categoryName
				 FROM payee_rules r LEFT JOIN categories c ON c.id = r.category_id
				 ORDER BY r.payee COLLATE NOCASE`
			)
			.all() as Omit<PayeeRule, 'tags'>[]
	).map((r) => ({ ...r, tags: tags.get(r.id) ?? [] }));
}

/** Put a rule's tags on a transaction. */
export function tagFromRule(db: DB, ruleId: number, txnId: number) {
	db.prepare(
		`INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id)
		 SELECT ?, tag_id FROM payee_rule_tags WHERE rule_id = ?`
	).run(txnId, ruleId);
}

/**
 * The rule for a bank description (its text contains the rule's) or, failing that, for a
 * payee name. The longest matching text wins.
 */
export function ruleFor(db: DB, bankText: string | null, payee: string | null): PayeeRule | null {
	const rules = listRules(db);
	if (bankText) {
		const text = squash(bankText);
		const hit = rules
			.filter((r) => r.match && text.includes(squash(r.match)))
			.sort((a, b) => b.match.length - a.match.length)[0];
		if (hit) return hit;
	}
	if (payee) {
		const p = squash(payee);
		return rules.find((r) => squash(r.payee) === p) ?? null;
	}
	return null;
}

/** Add a rule, or change one (a payee has one rule). Returns its id. */
export function saveRule(
	db: DB,
	rule: {
		id?: number;
		payee: string;
		match?: string;
		categoryId: number | null;
		/** Tag names; left out, the rule's tags stay as they are. */
		tags?: string[];
	}
): number {
	return db.transaction(() => {
		const id = saveRuleOnly(db, rule);
		if (rule.tags) {
			db.prepare('DELETE FROM payee_rule_tags WHERE rule_id = ?').run(id);
			const put = db.prepare(
				'INSERT OR IGNORE INTO payee_rule_tags (rule_id, tag_id) VALUES (?, ?)'
			);
			for (const name of rule.tags)
				if (name.trim()) {
					try {
						put.run(id, tagNamed(db, name));
					} catch (e) {
						// Shown on the rules page like the rule's other problems.
						if (e instanceof TagProblem) throw new RuleProblem(e.message);
						throw e;
					}
				}
		}
		return id;
	})();
}

function saveRuleOnly(
	db: DB,
	rule: {
		id?: number;
		payee: string;
		match?: string;
		categoryId: number | null;
		tags?: string[];
	}
): number {
	const payee = rule.payee.trim();
	const match = (rule.match ?? '').trim();
	if (!payee) throw new RuleProblem('Enter the payee.');
	if (match && match.length < 3) throw new RuleProblem('Use at least 3 letters of the bank text.');
	if (rule.categoryId === null && !match && !rule.tags?.some((t) => t.replace(/#/g, '').trim()))
		throw new RuleProblem('Choose a category, a tag, or the bank text that means this payee.');
	if (rule.categoryId !== null) {
		const kind = db
			.prepare('SELECT kind FROM categories WHERE id = ?')
			.pluck()
			.get(rule.categoryId);
		if (kind === undefined) throw new RuleProblem('Choose a category.');
		if (kind === 'card_payment' || kind === 'pot')
			throw new RuleProblem('That category fills by itself; choose a spending category.');
	}
	const same = db
		.prepare('SELECT id FROM payee_rules WHERE payee = ? COLLATE NOCASE')
		.pluck()
		.get(payee) as number | undefined;
	const id = rule.id ?? same;
	if (same !== undefined && rule.id !== undefined && same !== rule.id)
		throw new RuleProblem(`${payee} already has a rule.`);
	if (id !== undefined) {
		const r = db
			.prepare('UPDATE payee_rules SET payee = ?, match = ?, category_id = ? WHERE id = ?')
			.run(payee, match, rule.categoryId, id);
		if (!r.changes) throw new RuleProblem('That rule is gone.');
		return id;
	}
	return Number(
		db
			.prepare('INSERT INTO payee_rules (payee, match, category_id) VALUES (?, ?, ?)')
			.run(payee, match, rule.categoryId).lastInsertRowid
	);
}

export function deleteRule(db: DB, id: number) {
	db.prepare('DELETE FROM payee_rules WHERE id = ?').run(id);
}

interface Waiting {
	id: number;
	payee: string;
	bank_payee: string | null;
	amount: number;
	partner_share: number;
	on_budget: number;
	review: string | null;
}

/** Spending and income waiting in the Inbox that a rule matches. */
function waitingFor(db: DB, rule: PayeeRule): Waiting[] {
	return (
		db
			.prepare(
				`SELECT t.id, t.payee, t.bank_payee, t.amount, t.partner_share, a.on_budget, t.review
				 FROM transactions t JOIN accounts a ON a.id = t.account_id
				 WHERE t.approved = 0 AND t.kind = 'regular'`
			)
			.all() as Waiting[]
	).filter((t) => ruleFor(db, t.bank_payee, t.payee)?.id === rule.id);
}

/** Fill in the Inbox's waiting transactions that a rule matches. Returns how many. */
export function applyToInbox(db: DB, ruleId: number): number {
	const rule = listRules(db).find((r) => r.id === ruleId);
	if (!rule) throw new RuleProblem('That rule is gone.');
	const rows = waitingFor(db, rule);
	const setPayee = db.prepare('UPDATE transactions SET payee = ? WHERE id = ?');
	const ready = db.prepare(
		`UPDATE transactions SET review = NULL WHERE id = ? AND review = 'new_payee'`
	);
	const dropLines = db.prepare('DELETE FROM transaction_lines WHERE transaction_id = ?');
	const addLine = db.prepare(
		'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
	);
	const lineCount = db
		.prepare('SELECT COUNT(*) FROM transaction_lines WHERE transaction_id = ?')
		.pluck();
	db.transaction(() => {
		for (const t of rows) {
			setPayee.run(rule.payee, t.id);
			// A transaction you've split across categories keeps its split.
			if (rule.categoryId !== null && t.on_budget && (lineCount.get(t.id) as number) <= 1) {
				dropLines.run(t.id);
				addLine.run(t.id, rule.categoryId, t.amount - t.partner_share);
			}
			if (rule.categoryId !== null || !t.on_budget) ready.run(t.id);
			tagFromRule(db, rule.id, t.id);
		}
	})();
	return rows.length;
}
