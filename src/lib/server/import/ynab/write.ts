import type { DB } from '../../db';
import { moveEmojisIntoIcons } from '../../db/steps.ts';
import { ensurePotCategories, sharePotBills } from '../../pot.ts';
import type { CategoryRef, ImportPlan } from './convert';

/** Write a converted YNAB export into an empty database, all-or-nothing. */
export function writeImport(db: DB, plan: ImportPlan) {
	const existing = db.prepare('SELECT COUNT(*) FROM accounts').pluck().get() as number;
	if (existing > 0)
		throw new Error('Database already has accounts; YNAB import only runs on an empty database');

	db.transaction(() => {
		const person = db.prepare('INSERT INTO people (id, name, is_self) VALUES (?, ?, ?)');
		for (const p of plan.people) person.run(p.id, p.name, p.isSelf ? 1 : 0);
		const accountIds = new Map<string, number>();
		const account = db.prepare(
			`INSERT INTO accounts
			 (name, kind, on_budget, closed, role, partner_id, partner_share_pct, source_name)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
		);
		for (const a of plan.accounts) {
			const info = account.run(
				a.name,
				a.kind,
				a.onBudget ? 1 : 0,
				a.closed ? 1 : 0,
				a.role,
				a.partnerId,
				a.partnerSharePct,
				a.sourceName
			);
			accountIds.set(a.name, Number(info.lastInsertRowid));
		}

		const groupIds = new Map<string, number>();
		const group = db.prepare('INSERT INTO category_groups (name, hidden, sort) VALUES (?, ?, ?)');
		plan.groups.forEach((g, i) => {
			groupIds.set(g.name, Number(group.run(g.name, g.hidden ? 1 : 0, i).lastInsertRowid));
		});

		const catIds = new Map<string, number>();
		const catKey = (c: CategoryRef) => `${c.group}\u0000${c.name}`;
		const cat = db.prepare(
			'INSERT INTO categories (group_id, name, kind, account_id, hidden, sort) VALUES (?, ?, ?, ?, ?, ?)'
		);
		plan.categories.forEach((c, i) => {
			const id = cat.run(
				groupIds.get(c.group),
				c.name,
				c.kind,
				c.cardAccount ? accountIds.get(c.cardAccount) : null,
				c.hidden ? 1 : 0,
				i
			).lastInsertRowid;
			catIds.set(catKey(c), Number(id));
		});
		// YNAB keeps emojis in names; Tanuki keeps them as the icon.
		moveEmojisIntoIcons(db);
		const catId = (c: CategoryRef | null) => {
			if (!c) return null;
			const id = catIds.get(catKey(c));
			if (id === undefined) throw new Error(`Unknown category ${c.group}: ${c.name}`);
			return id;
		};

		const txn = db.prepare(
			`INSERT INTO transactions
			 (account_id, date, payee, memo, amount, cleared, kind, person_id, partner_share, source, source_ref)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ynab', ?)`
		);
		const line = db.prepare(
			'INSERT INTO transaction_lines (transaction_id, category_id, amount, memo) VALUES (?, ?, ?, ?)'
		);
		const txnIds = new Map<string, number>();
		for (const t of plan.transactions) {
			const id = Number(
				txn.run(
					accountIds.get(t.account),
					t.date,
					t.payee,
					t.memo,
					t.amount,
					t.cleared,
					t.kind,
					t.personId,
					t.partnerShare,
					t.ref
				).lastInsertRowid
			);
			txnIds.set(t.ref, id);
			for (const l of t.lines) line.run(id, catId(l.category), l.amount, l.memo);
		}
		const peer = db.prepare('UPDATE transactions SET transfer_peer_id = ? WHERE id = ?');
		for (const t of plan.transactions) {
			if (t.peerRef) peer.run(txnIds.get(t.peerRef), txnIds.get(t.ref));
		}

		const sched = db.prepare(
			`INSERT INTO scheduled_transactions
			 (account_id, next_date, payee, memo, amount, partner_share, category_id, source)
			 VALUES (?, ?, ?, ?, ?, ?, ?, 'ynab')`
		);
		for (const s of plan.scheduled) {
			sched.run(
				accountIds.get(s.account),
				s.date,
				s.payee,
				s.memo,
				s.amount,
				s.partnerShare,
				catId(s.category)
			);
		}

		const hist = db.prepare(
			'INSERT INTO ynab_plan_history (month, category_id, assigned, activity, available) VALUES (?, ?, ?, ?, ?)'
		);
		for (const p of plan.planHistory) {
			hist.run(
				p.month,
				catId({ group: p.group, name: p.category }),
				p.assigned,
				p.activity,
				p.available
			);
		}

		const issue = db.prepare(
			"INSERT INTO import_issues (source, code, message, amount, date, ref) VALUES ('ynab', ?, ?, ?, ?, ?)"
		);
		for (const i of plan.issues)
			issue.run(i.code, i.message, i.amount ?? null, i.date ?? null, i.ref ?? null);

		// Shared pots (D4): a category for each, and their bills charged at your share.
		ensurePotCategories(db);
		sharePotBills(db);
	})();
}
