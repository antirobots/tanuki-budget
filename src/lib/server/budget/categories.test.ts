/** Category tools and targets (D8), with a made-up budget. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from '../db/index.ts';
import { monthBudget, setAssigned, startBudget } from './budget.ts';
import {
	addCategory,
	addGroup,
	CategoryProblem,
	deleteCategory,
	editCategory,
	moveCategory,
	moveGroup,
	renameGroup,
	setCategoryHidden,
	setGroupHidden
} from './categories.ts';

let db: DB;
beforeEach(() => {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO accounts (id, name, kind, on_budget) VALUES (1, 'Chequing', 'cash', 1);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Inflow', 0, 0), (2, 'Bills', 0, 1), (3, 'Fun', 0, 2);
		INSERT INTO categories (id, group_id, name, kind, sort) VALUES
		  (1, 1, 'Ready to Assign', 'ready_to_assign', 0),
		  (2, 2, 'Rent', 'regular', 0),
		  (3, 2, 'Hydro', 'regular', 1),
		  (4, 3, 'Dining', 'regular', 0);
		INSERT INTO transactions (id, account_id, date, amount, cleared, kind, source)
		  VALUES (1, 1, '2026-02-01', 500000, 'cleared', 'regular', 'manual');
		INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (1, 1, 500000);
	`);
	startBudget(db, '2026-03');
});

const names = (groupId: number) =>
	db
		.prepare('SELECT name FROM categories WHERE group_id = ? ORDER BY sort, id')
		.pluck()
		.all(groupId);
const shownGroups = () =>
	monthBudget(db, '2026-03')
		.groups.filter((g) => !g.hidden)
		.map(
			(g) =>
				`${g.name}: ${g.categories
					.filter((c) => !c.hidden)
					.map((c) => c.name)
					.join(', ')}`
		);

describe('category tools', () => {
	it('adds, renames, moves and reorders categories', () => {
		const id = addCategory(db, 3, '  Movies ');
		expect(names(3)).toEqual(['Dining', 'Movies']);
		moveCategory(db, id, -1);
		expect(names(3)).toEqual(['Movies', 'Dining']);
		moveCategory(db, id, -1); // already first: nothing happens
		expect(names(3)).toEqual(['Movies', 'Dining']);
		editCategory(db, id, { name: 'Cinema', groupId: 2 });
		expect(names(2)).toEqual(['Rent', 'Hydro', 'Cinema']);
		expect(() => editCategory(db, id, { name: 'Rent' })).toThrow(CategoryProblem);
		expect(() => addCategory(db, 1, 'Bonus')).toThrow(CategoryProblem); // Ready to Assign's group
		expect(() => addCategory(db, 2, '   ')).toThrow(CategoryProblem);
	});

	it('hides and shows categories and groups', () => {
		setCategoryHidden(db, 3, true);
		setGroupHidden(db, 3, true);
		expect(shownGroups()).toEqual(['Bills: Rent']);
		setCategoryHidden(db, 3, false);
		setGroupHidden(db, 3, false);
		expect(shownGroups()).toEqual(['Bills: Rent, Hydro', 'Fun: Dining']);
	});

	it('adds, renames and reorders groups', () => {
		const g = addGroup(db, 'Saving');
		renameGroup(db, g, 'Savings');
		moveGroup(db, g, -1);
		expect(db.prepare('SELECT name FROM category_groups ORDER BY sort').pluck().all()).toEqual([
			'Inflow',
			'Bills',
			'Savings',
			'Fun'
		]);
		expect(() => addGroup(db, 'Fun')).toThrow(CategoryProblem);
	});

	it('deletes only a category that was never used', () => {
		const fresh = addCategory(db, 3, 'Oops');
		deleteCategory(db, fresh);
		expect(names(3)).toEqual(['Dining']);
		setAssigned(db, '2026-03', 4, 1000);
		expect(() => deleteCategory(db, 4)).toThrow(CategoryProblem);
	});
});
