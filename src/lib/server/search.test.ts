/** Search, with made-up transactions. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from './db/index.ts';
import { pageOf, parseQuery, search } from './search.ts';
import { addTag } from './tags.ts';

let db: DB;
let nextId = 1;

function txn(
	account: number,
	date: string,
	payee: string,
	amount: number,
	extra: { memo?: string; bank?: string; cat?: number } = {}
) {
	const id = nextId++;
	db.prepare(
		`INSERT INTO transactions (id, account_id, date, payee, bank_payee, memo, amount, cleared, kind, partner_share, source)
		 VALUES (?, ?, ?, ?, ?, ?, ?, 'cleared', 'regular', 0, 'manual')`
	).run(id, account, date, payee, extra.bank ?? null, extra.memo ?? '', amount);
	if (extra.cat)
		db.prepare(
			'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
		).run(id, extra.cat, amount);
	return id;
}
const found = (text: string, range = {}) => search(db, text, range).rows.map((r) => r.payee);

beforeEach(() => {
	nextId = 1;
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1);
		INSERT INTO accounts (id, name, kind, on_budget, closed) VALUES (1, 'Chequing', 'cash', 1, 0), (2, 'Old card', 'credit', 1, 1);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Everyday', 0, 1);
		INSERT INTO categories (id, group_id, name, sort) VALUES (1, 1, 'Groceries', 1), (2, 1, 'Fun', 2);
	`);
	txn(1, '2026-10-02', 'Corner Market', -4210, { cat: 1, bank: 'CORNER MKT #12' });
	txn(1, '2026-11-05', 'Cinema', -2500, { cat: 2, memo: 'birthday with Ana' });
	txn(1, '2026-11-20', 'Employer', 300000);
	txn(2, '2025-03-01', 'Route 66 Diner', -6600, { cat: 2 });
	txn(1, '2026-12-01', 'Corner Market', -9000, { cat: 1 });
});

describe('search', () => {
	it('reads words and amounts', () => {
		expect(parseQuery('Corner  >500 42.10 $7 <=1,200.5')).toEqual([
			{ word: 'corner' },
			{ op: '>', cents: 50000, orText: null },
			{ op: '=', cents: 4210, orText: '42.10' },
			{ op: '=', cents: 700, orText: null },
			{ op: '<=', cents: 120050, orText: null }
		]);
	});

	it('finds by payee, bank text, memo or category, any case, newest first', () => {
		expect(found('corner')).toEqual(['Corner Market', 'Corner Market']);
		expect(found('mkt')).toEqual(['Corner Market']);
		expect(found('BIRTHDAY')).toEqual(['Cinema']);
		expect(found('fun')).toEqual(['Cinema', 'Route 66 Diner']);
	});

	it('needs every word to match', () => {
		expect(found('corner groceries')).toEqual(['Corner Market', 'Corner Market']);
		expect(found('corner fun')).toEqual([]);
	});

	it('finds amounts of either sign, exactly or compared', () => {
		expect(found('42.10')).toEqual(['Corner Market']);
		expect(found('$25')).toEqual(['Cinema']);
		expect(found('3000')).toEqual(['Employer']);
		expect(found('>80')).toEqual(['Corner Market', 'Employer']);
		expect(found('<30')).toEqual(['Cinema']);
		expect(found('corner >50')).toEqual(['Corner Market']);
	});

	it('lets a bare number match a name too, but not with $', () => {
		expect(found('66')).toEqual(['Route 66 Diner']);
		expect(found('$66')).toEqual(['Route 66 Diner']);
		expect(found('$12')).toEqual([]);
		expect(found('12')).toEqual(['Corner Market']);
	});

	it('looks in closed accounts and keeps to a date range', () => {
		expect(search(db, 'diner').rows[0].accountName).toBe('Old card');
		expect(found('corner', { from: '2026-11-01' })).toEqual(['Corner Market']);
		expect(found('', { from: '2026-11-01', to: '2026-11-30' })).toEqual(['Employer', 'Cinema']);
	});

	it('counts and totals every match, not just the ones shown', () => {
		const r = search(db, 'corner', {}, 1);
		expect(r.rows).toHaveLength(1);
		expect(r.count).toBe(2);
		expect(r.total).toBe(-13210);
		expect(search(db, '   ').count).toBe(0);
	});

	it('works out which page of its account a transaction is on', () => {
		expect(pageOf(db, 5, 2)).toEqual({ accountId: 1, page: 1 });
		expect(pageOf(db, 2, 2)).toEqual({ accountId: 1, page: 2 });
		expect(pageOf(db, 1, 2)).toEqual({ accountId: 1, page: 2 });
		expect(pageOf(db, 4, 2)).toEqual({ accountId: 2, page: 1 });
		expect(pageOf(db, 99, 2)).toBeNull();
	});
});

describe('search by tag', () => {
	beforeEach(() => {
		addTag(db, [2, 3], 'Side business');
		addTag(db, [1], 'Trip');
	});

	it('finds a #tag exactly, writing spaces as dashes or leaving them out', () => {
		expect(parseQuery('#Side-business')).toEqual([{ tag: 'side-business' }]);
		expect(found('#side-business')).toEqual(['Employer', 'Cinema']);
		expect(found('#sidebusiness')).toEqual(['Employer', 'Cinema']);
		expect(found('#side')).toEqual([]);
		expect(found('#trip corner')).toEqual(['Corner Market']);
	});

	it('finds tag names as words too', () => {
		expect(found('trip')).toEqual(['Corner Market']);
	});
});
