/** Targets (D8), with a made-up budget. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from '../db/index.ts';
import { autoAssign } from './autoassign.ts';
import { monthBudget, setAssigned, startBudget } from './budget.ts';
import {
	clearTarget,
	cycleStart,
	datesInMonth,
	setTarget,
	targetStatus,
	type TargetInput
} from './targets.ts';

const target = (t: Partial<TargetInput>): TargetInput => ({
	kind: 'monthly',
	amount: 10000,
	mode: 'set_aside',
	startDate: null,
	dueDate: null,
	monthOfYear: null,
	dueDay: null,
	everyMonths: null,
	firstDue: null,
	...t
});

describe('how much a month asks for', () => {
	it('counts the dates that fall in the month', () => {
		// Fridays in November 2026: 6, 13, 20, 27. In January 2027: 1, 8, 15, 22, 29.
		expect(datesInMonth('2026-11-06', 7, '2026-11')).toBe(4);
		expect(datesInMonth('2026-11-06', 7, '2027-01')).toBe(5);
		// Every 2 weeks from Nov 6: Nov 6, 20; Dec 4, 18; Jan 1, 15, 29.
		expect(datesInMonth('2026-11-06', 14, '2026-11')).toBe(2);
		expect(datesInMonth('2026-11-06', 14, '2027-01')).toBe(3);
		// Nothing before the start date.
		expect(datesInMonth('2026-11-20', 14, '2026-10')).toBe(0);
	});

	it('every 2 weeks: a mortgage paid fortnightly asks for 2 or 3 payments', () => {
		const mortgage = target({ kind: 'biweekly', amount: 100000, startDate: '2026-11-06' });
		expect(targetStatus(mortgage, '2026-11', 100001, -99260, -200000)).toMatchObject({
			times: 2,
			perMonth: 200000,
			needed: 99999
		});
		expect(targetStatus(mortgage, '2027-01', 0, 0, 0)).toMatchObject({ times: 3, needed: 300000 });
	});

	it('weekly: one amount per Friday', () => {
		const t = target({ kind: 'weekly', amount: 29210, startDate: '2026-11-06' });
		expect(targetStatus(t, '2026-11', 0, 0, 0).needed).toBe(4 * 29210);
	});

	it('"set aside" assigns the full amount even with money left; "refill" only tops up', () => {
		// $100 a month; $30 left from last month, nothing assigned or spent yet.
		const setAside = target({ amount: 10000 });
		const refill = target({ amount: 10000, mode: 'refill' });
		expect(targetStatus(setAside, '2026-11', 0, 3000, 0).needed).toBe(10000);
		expect(targetStatus(refill, '2026-11', 0, 3000, 0).needed).toBe(7000);
		// Spending this month doesn't make a refill ask for more.
		expect(targetStatus(refill, '2026-11', 7000, 1000, -9000).needed).toBe(0);
	});

	it('"$X by a month" spreads what is left over the months to go', () => {
		const t = target({ kind: 'by_date', amount: 152000, dueDate: '2027-07-02' });
		// Nov to Jul is 9 months; 791.65 already saved before November's assigning.
		expect(targetStatus(t, '2026-11', 15833, 94998, 0)).toMatchObject({
			perMonth: Math.ceil((152000 - 79165) / 9),
			needed: 0
		});
		expect(targetStatus(t, '2027-06', 0, 0, 0)).toMatchObject({ perMonth: 76000, needed: 76000 });
		// Past the date: everything left is needed now.
		expect(targetStatus(t, '2027-09', 0, 100000, 0).needed).toBe(52000);
	});

	it('yearly: saves towards the next one, then starts again', () => {
		const t = target({ kind: 'yearly', amount: 120000, monthOfYear: 7 });
		expect(targetStatus(t, '2026-11', 0, 0, 0)).toMatchObject({ due: '2027-07', perMonth: 13334 });
		// July itself: the rest is due now.
		expect(targetStatus(t, '2027-07', 0, 110000, 0)).toMatchObject({
			due: '2027-07',
			needed: 10000
		});
		// August, after it was paid: next July, 12 months away.
		expect(targetStatus(t, '2027-08', 0, 0, 0)).toMatchObject({ due: '2028-07', perMonth: 10000 });
	});

	it('yearly: money already spent this round counts as funded (a yearly tax bill, as in YNAB)', () => {
		const t = target({ kind: 'yearly', amount: 50000, monthOfYear: 3, dueDay: 1 });
		// This round began the day after last March 1.
		expect(cycleStart(t, '2026-11')).toBe('2026-03-02');
		// $263.45 left from before, $134.70 already spent this round, $20.37 assigned now.
		expect(targetStatus(t, '2026-11', 2037, 28382, 0, 13470)).toMatchObject({
			perMonth: 2037,
			needed: 0
		});
		// Without counting the spending it would look short.
		expect(targetStatus(t, '2026-11', 2037, 28382, 0).needed).toBeGreaterThan(0);
	});

	it('keeps the day a bill is due; a short month uses its last day', () => {
		const bill = target({ amount: 50000, dueDay: 1 });
		expect(targetStatus(bill, '2026-11', 0, 0, 0).dueOn).toBe('2026-11-01');
		const rent = target({ amount: 100000, dueDay: 31 });
		expect(targetStatus(rent, '2027-02', 0, 0, 0).dueOn).toBe('2027-02-28');
		const taxes = target({ kind: 'yearly', amount: 200000, monthOfYear: 7, dueDay: 2 });
		expect(targetStatus(taxes, '2026-11', 0, 0, 0)).toMatchObject({
			due: '2027-07',
			dueOn: '2027-07-02'
		});
		const once = target({ kind: 'by_date', amount: 5000, dueDate: '2027-03-15' });
		expect(targetStatus(once, '2026-11', 0, 0, 0)).toMatchObject({
			due: '2027-03',
			dueOn: '2027-03-15'
		});
		// The day doesn't change the amount.
		expect(targetStatus(bill, '2026-11', 0, 0, 0).needed).toBe(
			targetStatus(target({ amount: 50000 }), '2026-11', 0, 0, 0).needed
		);
	});
});

describe('targets in the budget', () => {
	let db: DB;
	beforeEach(() => {
		db = openDb(':memory:');
		db.exec(`
			INSERT INTO accounts (id, name, kind, on_budget) VALUES (1, 'Chequing', 'cash', 1);
			INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Inflow', 0, 0), (2, 'Bills', 0, 1);
			INSERT INTO categories (id, group_id, name, kind, sort) VALUES
			  (1, 1, 'Ready to Assign', 'ready_to_assign', 0),
			  (2, 2, 'Rent', 'regular', 0),
			  (3, 2, 'Hydro', 'regular', 1);
			INSERT INTO transactions (id, account_id, date, amount, cleared, kind, source)
			  VALUES (1, 1, '2026-02-01', 500000, 'cleared', 'regular', 'manual');
			INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (1, 1, 500000);
		`);
		startBudget(db, '2026-03');
	});
	const cat = (id: number) =>
		monthBudget(db, '2026-03')
			.groups.flatMap((g) => g.categories)
			.find((c) => c.id === id)!;

	it('shows on the category and fills Assigned in one go', () => {
		setTarget(db, 2, target({ amount: 120000 }));
		setTarget(db, 3, target({ kind: 'by_date', amount: 30000, dueDate: '2026-05-15' }));
		setAssigned(db, '2026-03', 2, 20000);
		expect(cat(2).target).toMatchObject({ needed: 100000 });
		expect(cat(3).target).toMatchObject({ perMonth: 10000, needed: 10000 });
		expect(autoAssign(db, '2026-03', 'underfunded', null)).toEqual({ count: 2, change: 110000 });
		expect(cat(2)).toMatchObject({ assigned: 120000, target: { needed: 0 } });
		expect(cat(3)).toMatchObject({ assigned: 10000, target: { needed: 0 } });
		expect(monthBudget(db, '2026-03').readyToAssign).toBe(500000 - 130000);
		clearTarget(db, 2);
		expect(cat(2).target).toBeNull();
	});

	it('keeps only the fields a kind of target uses', () => {
		setTarget(db, 2, target({ kind: 'biweekly', startDate: '2026-03-06', dueDate: '2026-09-01' }));
		expect(db.prepare('SELECT * FROM category_targets').get()).toMatchObject({
			kind: 'biweekly',
			start_date: '2026-03-06',
			due_date: null
		});
		expect(() => setTarget(db, 2, target({ kind: 'weekly' }))).toThrow();
	});

	const at = (id: number, month: string) =>
		monthBudget(db, month)
			.groups.flatMap((g) => g.categories)
			.find((c) => c.id === id)!;
	const spend = (id: number, date: string, amount: number, category: number) => {
		db.prepare(
			`INSERT INTO transactions (id, account_id, date, amount, cleared, kind, source)
			 VALUES (?, 1, ?, ?, 'cleared', 'regular', 'manual')`
		).run(id, date, amount);
		db.prepare(
			'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
		).run(id, category, amount);
	};

	it('every few months saves up for the next time it is due', () => {
		// Hydro: $40 every 2 months, next due April 2. March and April share it.
		setTarget(db, 3, target({ amount: 4000, everyMonths: 2, firstDue: '2026-04-02' }));
		expect(cat(3).target).toMatchObject({ perMonth: 2000, due: '2026-04', dueOn: '2026-04-02' });
		setAssigned(db, '2026-03', 3, 2000);
		setAssigned(db, '2026-04', 3, 2000);
		spend(10, '2026-04-02', -4000, 3);
		// After paying, May and June save for June 2.
		expect(at(3, '2026-05').target).toMatchObject({ due: '2026-06', perMonth: 2000 });
		expect(
			db.prepare('SELECT every_months, first_due, due_day FROM category_targets').get()
		).toEqual({
			every_months: 2,
			first_due: '2026-04-02',
			due_day: null
		});
		expect(() => setTarget(db, 3, target({ everyMonths: 2 }))).toThrow();
	});

	it('says how much is more than needed, and Overfunded moves just that back', () => {
		setTarget(db, 2, target({ amount: 100000 })); // rent: $1,000 a month
		setTarget(db, 3, target({ kind: 'by_date', amount: 30000, dueDate: '2026-05-15' }));
		setAssigned(db, '2026-03', 2, 250000);
		setAssigned(db, '2026-03', 3, 35000);
		expect(cat(2).target!.extra).toBe(150000);
		expect(cat(3).target!.extra).toBe(5000);
		// Seen from February, March is still to come: nothing is "more than needed" yet.
		const fromFebruary = monthBudget(db, '2026-03', '2026-02-15').groups.flatMap(
			(g) => g.categories
		);
		expect(fromFebruary.find((c) => c.id === 2)!.target!.extra).toBe(0);
		// Paying this month's rent doesn't change what's extra.
		spend(11, '2026-03-01', -100000, 2);
		expect(cat(2).target!.extra).toBe(150000);
		expect(autoAssign(db, '2026-03', 'overfunded', null)).toEqual({ count: 2, change: -155000 });
		expect(cat(2)).toMatchObject({ assigned: 100000, available: 0 });
		expect(cat(3)).toMatchObject({ assigned: 30000, available: 30000 });
		expect(cat(2).target!.extra).toBe(0);
		// A refill target: anything above what it refills to, less what's spent this month.
		// $1,000 already went on rent, more than the $200 it refills to: all $250 is extra.
		setTarget(db, 2, target({ amount: 20000, mode: 'refill' }));
		setAssigned(db, '2026-03', 2, 125000);
		expect(cat(2).target!.extra).toBe(25000);
	});

	it('Overfunded and Underfunded never undo each other, whatever the target', () => {
		const targets: Partial<TargetInput>[] = [
			{ amount: 3920 },
			{ amount: 3920, mode: 'refill' },
			{ kind: 'weekly', amount: 5000, startDate: '2026-03-06' },
			{ kind: 'biweekly', amount: 58420, startDate: '2026-03-06', mode: 'refill' },
			{ amount: 4006, everyMonths: 2, firstDue: '2026-04-02' },
			{ kind: 'yearly', amount: 100000, monthOfYear: 7 },
			{ kind: 'by_date', amount: 30000, dueDate: '2026-05-15' }
		];
		// Money left from February (assigned there before the budget's start, so an opening),
		// spending this month, and what's assigned now: a spread of each.
		let id = 100;
		for (const t of targets)
			for (const left of [0, 1120, 50000])
				for (const spent of [0, 3920])
					for (const assigned of [0, 2800, 3920, 80000]) {
						db.prepare('DELETE FROM budget_openings WHERE category_id = 3').run();
						db.prepare('DELETE FROM transaction_lines WHERE category_id = 3').run();
						if (left) db.prepare('INSERT INTO budget_openings VALUES (3, ?)').run(left);
						if (spent) spend(id++, '2026-03-10', -spent, 3);
						setTarget(db, 3, target(t));
						setAssigned(db, '2026-03', 3, assigned);
						const where = `${JSON.stringify(t)} left ${left} spent ${spent} assigned ${assigned}`;
						autoAssign(db, '2026-03', 'overfunded', [3]);
						expect(cat(3).target!.extra, `overfunded leaves extra: ${where}`).toBe(0);
						autoAssign(db, '2026-03', 'underfunded', [3]);
						expect(cat(3).target!.extra, `underfunded then extra: ${where}`).toBe(0);
						setAssigned(db, '2026-03', 3, assigned);
						autoAssign(db, '2026-03', 'underfunded', [3]);
						autoAssign(db, '2026-03', 'overfunded', [3]);
						expect(cat(3).target!.needed, `underfunded, overfunded, short: ${where}`).toBe(0);
					}
	});
});
