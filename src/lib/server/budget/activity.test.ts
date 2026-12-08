/** A category's activity list always adds up to its Activity figure. */
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from '../db/index.ts';
import { categoryActivity } from './activity.ts';
import { addMonths, budgetStart, monthBudget, setAssigned, startBudget } from './budget.ts';

describe('activity entries, made up', () => {
	it('lists card spending moving into the card payment category, and payments out', () => {
		const db = openDb(':memory:');
		db.exec(`
			INSERT INTO accounts (id, name, kind, on_budget) VALUES (1, 'Chequing', 'cash', 1), (2, 'Card', 'credit', 1);
			INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Inflow', 0, 0), (2, 'Everyday', 0, 1);
			INSERT INTO categories (id, group_id, name, kind, account_id, sort) VALUES
			  (1, 1, 'Ready to Assign', 'ready_to_assign', NULL, 0),
			  (2, 2, 'Gas', 'regular', NULL, 1),
			  (3, 2, 'Card', 'card_payment', 2, 2);
			INSERT INTO transactions (id, account_id, date, payee, amount, cleared, kind, transfer_peer_id, source) VALUES
			  (1, 1, '2026-02-01', 'Pay', 100000, 'cleared', 'regular', NULL, 'manual'),
			  (2, 2, '2026-03-04', 'Shell', -6000, 'cleared', 'regular', NULL, 'manual'),
			  (3, 1, '2026-03-05', 'Esso', -4000, 'cleared', 'regular', NULL, 'manual'),
			  (4, 1, '2026-03-20', 'Transfer: Card', -6000, 'cleared', 'transfer', 5, 'manual'),
			  (5, 2, '2026-03-20', 'Transfer: Chequing', 6000, 'cleared', 'transfer', 4, 'manual');
			INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES
			  (1, 1, 100000), (2, 2, -6000), (3, 2, -4000);
		`);
		startBudget(db, '2026-03');
		setAssigned(db, '2026-03', 2, 10000);
		expect(categoryActivity(db, 2, '2026-03').map((i) => [i.payee, i.amount])).toEqual([
			['Esso', -4000],
			['Shell', -6000]
		]);
		expect(categoryActivity(db, 3, '2026-03').map((i) => [i.payee, i.amount, i.via])).toEqual([
			['Transfer: Chequing', -6000, 'payment'],
			['Shell', 6000, 'Gas']
		]);
	});
});

const LIVE = 'data/tanuki.db';
describe.skipIf(!existsSync(LIVE))('activity entries, on a copy of the live budget', () => {
	it('add up to Activity for every category, every month since the start', () => {
		const path = join(mkdtempSync(join(tmpdir(), 'tanuki-')), 'copy.db');
		// A consistent snapshot, recent changes included (the live database is in use).
		const live = new Database(LIVE, { readonly: true, fileMustExist: true });
		writeFileSync(path, live.serialize());
		live.close();
		const db = openDb(path);
		const start = budgetStart(db)!;
		for (let m = start; m <= addMonths(start, 2); m = addMonths(m, 1))
			for (const c of monthBudget(db, m).groups.flatMap((g) => g.categories)) {
				const sum = categoryActivity(db, c.id, m).reduce((s, i) => s + i.amount, 0);
				expect(sum, `${c.name} in ${m}`).toBe(c.activity);
			}
	});
});
