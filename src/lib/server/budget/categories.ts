/**
 * Managing categories and their groups from the budget screen (D8): add, rename, hide,
 * move between groups, reorder; delete only what was never used.
 */
import type { DB } from '../db/index.ts';

export class CategoryProblem extends Error {}

const clean = (name: string) => {
	const n = name.trim().replace(/\s+/g, ' ');
	if (!n) throw new CategoryProblem('Give it a name.');
	return n;
};

/** The group holding Ready to Assign isn't for your own categories. */
function assertOrdinaryGroup(db: DB, groupId: number) {
	const g = db
		.prepare(
			`SELECT EXISTS (SELECT 1 FROM categories WHERE group_id = g.id AND kind = 'ready_to_assign') AS inflow
			 FROM category_groups g WHERE g.id = ?`
		)
		.get(groupId) as { inflow: number } | undefined;
	if (!g) throw new CategoryProblem('No such group.');
	if (g.inflow) throw new CategoryProblem('That group is only for Ready to Assign.');
}

function category(db: DB, id: number) {
	const c = db.prepare('SELECT id, group_id, name, kind FROM categories WHERE id = ?').get(id) as
		{ id: number; group_id: number; name: string; kind: string } | undefined;
	if (!c || c.kind === 'ready_to_assign') throw new CategoryProblem('No such category.');
	return c;
}

function nameTaken(db: DB, groupId: number, name: string, exceptId = 0) {
	return !!db
		.prepare('SELECT 1 FROM categories WHERE group_id = ? AND name = ? AND id <> ?')
		.get(groupId, name, exceptId);
}

export function addCategory(db: DB, groupId: number, name: string): number {
	const n = clean(name);
	assertOrdinaryGroup(db, groupId);
	if (nameTaken(db, groupId, n))
		throw new CategoryProblem(`There's already a “${n}” in that group.`);
	const sort = db
		.prepare('SELECT COALESCE(MAX(sort), 0) + 1 FROM categories WHERE group_id = ?')
		.pluck()
		.get(groupId) as number;
	return Number(
		db
			.prepare('INSERT INTO categories (group_id, name, sort) VALUES (?, ?, ?)')
			.run(groupId, n, sort).lastInsertRowid
	);
}

/** Rename and/or move to another group (to the end of it). */
export function editCategory(db: DB, id: number, changes: { name?: string; groupId?: number }) {
	db.transaction(() => {
		const c = category(db, id);
		const name = changes.name === undefined ? c.name : clean(changes.name);
		const groupId = changes.groupId ?? c.group_id;
		if (groupId !== c.group_id) assertOrdinaryGroup(db, groupId);
		if (nameTaken(db, groupId, name, id))
			throw new CategoryProblem(`There's already a “${name}” in that group.`);
		const sort =
			groupId === c.group_id
				? undefined
				: (db
						.prepare('SELECT COALESCE(MAX(sort), 0) + 1 FROM categories WHERE group_id = ?')
						.pluck()
						.get(groupId) as number);
		db.prepare(
			'UPDATE categories SET name = ?, group_id = ?, sort = COALESCE(?, sort) WHERE id = ?'
		).run(name, groupId, sort ?? null, id);
	})();
}

export function setCategoryHidden(db: DB, id: number, hidden: boolean) {
	category(db, id);
	db.prepare('UPDATE categories SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id);
}

/** Move one place up (-1) or down (+1) within its group. */
export function moveCategory(db: DB, id: number, step: -1 | 1) {
	db.transaction(() => {
		const c = category(db, id);
		const ids = db
			.prepare('SELECT id FROM categories WHERE group_id = ? ORDER BY sort, id')
			.pluck()
			.all(c.group_id) as number[];
		swapAndRenumber(db, 'categories', ids, id, step);
	})();
}

function swapAndRenumber(
	db: DB,
	table: 'categories' | 'category_groups',
	ids: number[],
	id: number,
	step: number
) {
	const i = ids.indexOf(id);
	const j = i + step;
	if (j < 0 || j >= ids.length) return;
	[ids[i], ids[j]] = [ids[j], ids[i]];
	const set = db.prepare(`UPDATE ${table} SET sort = ? WHERE id = ?`);
	ids.forEach((x, n) => set.run(n, x));
}

/** Never used: nothing recorded against it anywhere, including the imported history. */
export function isUnused(db: DB, id: number): boolean {
	return !db
		.prepare(
			`SELECT 1 WHERE
			   EXISTS (SELECT 1 FROM transaction_lines WHERE category_id = @id)
			   OR EXISTS (SELECT 1 FROM budget_assignments WHERE category_id = @id)
			   OR EXISTS (SELECT 1 FROM budget_openings WHERE category_id = @id)
			   OR EXISTS (SELECT 1 FROM scheduled_transactions WHERE category_id = @id)
			   OR EXISTS (SELECT 1 FROM ynab_plan_history WHERE category_id = @id
			              AND (assigned <> 0 OR activity <> 0 OR available <> 0))
			   OR EXISTS (SELECT 1 FROM categories WHERE id = @id AND kind <> 'regular')`
		)
		.get({ id });
}

export function deleteCategory(db: DB, id: number) {
	db.transaction(() => {
		category(db, id);
		if (!isUnused(db, id)) throw new CategoryProblem('It has been used, so it can only be hidden.');
		db.prepare('DELETE FROM ynab_plan_history WHERE category_id = ?').run(id);
		db.prepare('DELETE FROM category_targets WHERE category_id = ?').run(id);
		db.prepare('DELETE FROM categories WHERE id = ?').run(id);
	})();
}

export function addGroup(db: DB, name: string): number {
	const n = clean(name);
	if (db.prepare('SELECT 1 FROM category_groups WHERE name = ?').get(n))
		throw new CategoryProblem(`There's already a group called “${n}”.`);
	const sort = db
		.prepare('SELECT COALESCE(MAX(sort), 0) + 1 FROM category_groups')
		.pluck()
		.get() as number;
	return Number(
		db.prepare('INSERT INTO category_groups (name, sort) VALUES (?, ?)').run(n, sort)
			.lastInsertRowid
	);
}

export function renameGroup(db: DB, id: number, name: string) {
	const n = clean(name);
	assertOrdinaryGroup(db, id);
	if (db.prepare('SELECT 1 FROM category_groups WHERE name = ? AND id <> ?').get(n, id))
		throw new CategoryProblem(`There's already a group called “${n}”.`);
	db.prepare('UPDATE category_groups SET name = ? WHERE id = ?').run(n, id);
}

export function setGroupHidden(db: DB, id: number, hidden: boolean) {
	assertOrdinaryGroup(db, id);
	db.prepare('UPDATE category_groups SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id);
}

export function moveGroup(db: DB, id: number, step: -1 | 1) {
	db.transaction(() => {
		assertOrdinaryGroup(db, id);
		const ids = db
			.prepare('SELECT id FROM category_groups ORDER BY sort, id')
			.pluck()
			.all() as number[];
		swapAndRenumber(db, 'category_groups', ids, id, step);
	})();
}

/** An icon is an emoji (or nothing); anything else is refused. */
function cleanIcon(icon: string | null): string | null {
	const i = icon?.trim() ?? '';
	if (!i) return null;
	if (i.length > 16 || !/\p{Extended_Pictographic}/u.test(i))
		throw new CategoryProblem('An icon has to be an emoji.');
	return i;
}

export function setCategoryIcon(db: DB, id: number, icon: string | null) {
	category(db, id);
	db.prepare('UPDATE categories SET icon = ? WHERE id = ?').run(cleanIcon(icon), id);
}

export function setGroupIcon(db: DB, id: number, icon: string | null) {
	assertOrdinaryGroup(db, id);
	db.prepare('UPDATE category_groups SET icon = ? WHERE id = ?').run(cleanIcon(icon), id);
}
