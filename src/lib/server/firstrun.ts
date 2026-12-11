/**
 * First-run setup for a brand-new install (DESIGN.md, "First-run guide"): you, Ready to
 * Assign, a starter list of categories to edit, and the budget started this month. It only
 * ever runs on a database with no accounts and no categories at all, so an install that
 * already has history is never touched.
 */
import type { DB } from './db/index.ts';
import { monthOf, startBudget } from './budget/budget.ts';

/** The starter categories. A new user renames, hides or deletes what they don't need. */
export const STARTER_GROUPS: { name: string; categories: string[] }[] = [
	{
		name: 'Bills',
		categories: ['Rent or mortgage', 'Utilities', 'Phone and internet', 'Insurance']
	},
	{
		name: 'Everyday',
		categories: ['Groceries', 'Dining out', 'Transport', 'Household', 'Health']
	},
	{
		name: 'Fun and goals',
		categories: ['Subscriptions', 'Gifts', 'Travel', 'Emergency fund']
	}
];

/** The group holding Ready to Assign. */
export const INFLOW_GROUP = 'Inflow';

/** True when nothing has been set up: no accounts and no categories. */
export function isFreshInstall(db: DB): boolean {
	const count = (table: string) =>
		db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;
	return count('accounts') === 0 && count('categories') === 0;
}

/**
 * Set up a fresh install for `who` (their name), with the budget starting in the month of
 * `today`. Returns false, and changes nothing, when the database isn't fresh.
 */
export function seedFirstRun(db: DB, who: string, today: string): boolean {
	return db.transaction(() => {
		if (!isFreshInstall(db)) return false;
		db.prepare(`INSERT OR IGNORE INTO people (id, name, is_self) VALUES ('me', ?, 1)`).run(
			who.trim() || 'Me'
		);
		const group = db.prepare('INSERT INTO category_groups (name, hidden, sort) VALUES (?, 0, ?)');
		const category = db.prepare(
			'INSERT INTO categories (group_id, name, kind, sort) VALUES (?, ?, ?, ?)'
		);
		const inflow = Number(group.run(INFLOW_GROUP, 0).lastInsertRowid);
		category.run(inflow, 'Ready to Assign', 'ready_to_assign', 0);
		STARTER_GROUPS.forEach((g, i) => {
			const id = Number(group.run(g.name, i + 1).lastInsertRowid);
			g.categories.forEach((name, n) => category.run(id, name, 'regular', n));
		});
		startBudget(db, monthOf(today));
		db.prepare(`INSERT INTO settings (key, value) VALUES ('guide', 'on')`).run();
		return true;
	})();
}
