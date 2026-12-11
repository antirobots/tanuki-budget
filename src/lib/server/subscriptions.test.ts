/** The subscription finder, with a made-up household's card and chequing account. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from './db/index.ts';
import {
	findSubscriptions,
	flagSubscription,
	subscriptionStates,
	unflagSubscription,
	markSeen,
	notesFor,
	setCancelled,
	setGroup,
	setHidden,
	unseenNotes
} from './subscriptions.ts';
import { saveSchedule } from './scheduled.ts';
import { recordStep, undo } from './undo.ts';
import { transactionRows } from './inbox/queries.ts';

let db: DB;
const TODAY = '2026-06-10';

function setup() {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Card', 'credit', 1, 'split', 'sam', 50);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Everyday', 0, 1);
		INSERT INTO categories (id, group_id, name, sort) VALUES
		  (1, 1, 'Apps', 1), (2, 1, 'Coffee', 2), (3, 1, 'Power', 3);
	`);
}

/** A charge of `dollars` on each date. */
function charge(
	payee: string,
	dates: string[],
	dollars: number | number[],
	o: { account?: number; category?: number; share?: boolean; source?: string } = {}
) {
	dates.forEach((date, i) => {
		const amount = -Math.round((Array.isArray(dollars) ? dollars[i] : dollars) * 100);
		const id = db
			.prepare(
				`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source,
				   partner_share, approved)
				 VALUES (?, ?, ?, ?, 'cleared', 'regular', ?, ?, 1)`
			)
			.run(
				o.account ?? 1,
				date,
				payee,
				amount,
				o.source ?? 'file',
				o.share ? Math.trunc(amount / 2) : 0
			).lastInsertRowid;
		db.prepare(
			'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
		).run(id, o.category ?? 1, amount);
	});
}

const monthly = (from: number, to: number, day = '05', year = '2026') =>
	Array.from(
		{ length: to - from + 1 },
		(_, i) => `${year}-${String(from + i).padStart(2, '0')}-${day}`
	);
const find = (payee: string) => findSubscriptions(db, TODAY).find((s) => s.payee === payee);

beforeEach(setup);

describe('finding repeating charges', () => {
	it('finds a monthly charge and what it costs you a year', () => {
		charge('Streamy', monthly(1, 6), 12.5);
		expect(find('Streamy')).toMatchObject({
			intervalLabel: 'Every month',
			latest: 1250,
			perYear: 15000,
			nextDate: '2026-07-05',
			group: 'subscription',
			status: 'active',
			count: 6
		});
	});

	it('counts only your share on a split card', () => {
		charge('Music', monthly(1, 6), 20, { account: 2, share: true });
		expect(find('Music')).toMatchObject({ latest: 2000, yours: 1000, perYear: 12000 });
	});

	it('leaves out a shop visited at random, and one-off buys from a subscription payee', () => {
		charge('Cafe', ['2026-01-03', '2026-01-20', '2026-03-02', '2026-05-28'], [4, 6.5, 5, 9], {
			category: 2
		});
		charge('Streamy', monthly(1, 6), 12.5);
		charge('Streamy', ['2026-03-17'], 89.99);
		expect(find('Cafe')).toBeUndefined();
		expect(find('Streamy')).toMatchObject({ count: 6, latest: 1250 });
	});

	it('finds a yearly charge from two at the same price, but not two café visits', () => {
		charge('Cloud Storage', ['2024-07-02', '2025-07-01'], 40);
		charge('Bakery', ['2025-05-02', '2026-05-04'], [7.35, 6.1], { category: 2 });
		expect(find('Cloud Storage')).toMatchObject({
			intervalLabel: 'Every year',
			nextDate: '2026-07-01',
			yearlySoon: true
		});
		expect(find('Bakery')).toBeUndefined();
	});

	it('calls one that varies each time a bill, shown as "about"', () => {
		charge('Power Co', monthly(1, 6, '20'), [80, 95, 70, 64, 88, 91], { category: 3 });
		expect(find('Power Co')).toMatchObject({ varies: true, group: 'bill' });
	});

	it("leaves out scheduled entries the bank hasn't sent yet, and transfers", () => {
		charge('Streamy', monthly(1, 2), 12.5);
		charge('Streamy', monthly(3, 6), 12.5, { source: 'scheduled' });
		expect(find('Streamy')).toBeUndefined();
	});
});

describe('what it points out', () => {
	it('a price rise, while it is news', () => {
		charge('Music', monthly(1, 6), [10, 10, 10, 10, 11.5, 11.5]);
		expect(find('Music')?.rose).toEqual({ from: 1000, to: 1150, on: '2026-05-05' });
		expect(findSubscriptions(db, '2026-09-01').find((s) => s.payee === 'Music')?.rose).toBeNull();
	});

	it("not a rise of a few cents' tax", () => {
		charge('Music', monthly(1, 6), [10, 10, 10, 10, 10.1, 10.1]);
		expect(find('Music')?.rose).toBeNull();
	});

	it('one that stopped, and "I cancelled it" until it charges again', () => {
		charge('Old App', monthly(1, 4), 9);
		expect(find('Old App')).toMatchObject({ status: 'stopped', stoppedRecently: true });
		setCancelled(db, find('Old App')!.key, '2026-04-05');
		expect(find('Old App')?.status).toBe('cancelled');
		charge('Old App', ['2026-06-05'], 9);
		expect(find('Old App')?.status).toBe('active');
	});

	it('a new one, unless it was already scheduled', () => {
		charge('Trial App', monthly(4, 6), 15);
		expect(find('Trial App')?.isNew).toBe(true);
		saveSchedule(db, {
			accountId: 1,
			nextDate: '2026-07-05',
			payee: 'Trial App',
			amount: -1500,
			categoryId: 1,
			every: 1,
			unit: 'month'
		});
		expect(find('Trial App')).toMatchObject({ isNew: false, scheduledId: expect.any(Number) });
	});

	it('joins a payee the bank renamed', () => {
		charge('ACME MEMBERSHIP', monthly(1, 3), 11);
		charge('Acme', monthly(4, 6), 11);
		const all = findSubscriptions(db, TODAY);
		expect(all).toHaveLength(1);
		expect(all[0]).toMatchObject({
			payee: 'Acme',
			count: 6,
			firstDate: '2026-01-05',
			status: 'active'
		});
	});

	it('each note once', () => {
		charge('Music', monthly(1, 6), [10, 10, 10, 10, 11.5, 11.5]);
		const notes = unseenNotes(db, TODAY);
		expect(notes.map((n) => n.text)).toEqual(['Music went up from $10.00 to $11.50 on May 5.']);
		markSeen(
			db,
			notes.map((n) => n.id)
		);
		expect(unseenNotes(db, TODAY)).toEqual([]);
	});
});

describe('only subscriptions', () => {
	it('gives no notes for a bill, until you say it is a subscription', () => {
		charge('Power Co', monthly(1, 6, '20'), [80, 95, 70, 64, 88, 91], { category: 3 });
		charge('Power Co', ['2026-05-28'], 300, { category: 3 });
		const stopped = (d: string) =>
			notesFor(findSubscriptions(db, d), d).filter((n) => n.payee === 'Power Co');
		expect(stopped('2026-08-30')).toEqual([]);
		setHidden(db, find('Power Co')!.key, false);
		expect(find('Power Co')?.group).toBe('subscription');
		expect(stopped('2026-08-30').map((n) => n.id)).toEqual(['stopped:power co:2026-06-20']);
	});

	it('takes "I cancelled it" before the charge is late', () => {
		charge('Trial App', monthly(1, 6), 15);
		setCancelled(db, find('Trial App')!.key, '2026-06-05');
		expect(find('Trial App')?.status).toBe('cancelled');
	});
});

describe('your choices', () => {
	it('hides "Not a subscription", and moves one to the other group', () => {
		charge('Barber', monthly(1, 6), 40);
		setHidden(db, find('Barber')!.key, true);
		expect(find('Barber')?.hidden).toBe(true);
		expect(
			notesFor(findSubscriptions(db, TODAY), TODAY).filter((n) => n.payee === 'Barber')
		).toEqual([]);
		setGroup(db, find('Barber')!.key, 'bill');
		expect(find('Barber')).toMatchObject({ group: 'bill', hidden: true });
	});
});

describe('subscriptions marked by hand', () => {
	const idOf = (payee: string, date: string) =>
		db
			.prepare('SELECT id FROM transactions WHERE payee = ? AND date = ?')
			.pluck()
			.get(payee, date) as number;

	it('lists a payee the finder cannot see, repeating as chosen, marked as added by you', () => {
		charge('Gym Pass', ['2026-05-20'], 30);
		expect(find('Gym Pass')).toBeUndefined();
		flagSubscription(db, idOf('Gym Pass', '2026-05-20'), '3:month');
		expect(find('Gym Pass')).toMatchObject({
			manual: true,
			group: 'subscription',
			intervalLabel: 'Every 3 months',
			latest: 3000,
			perYear: 12000,
			nextDate: '2026-08-20',
			status: 'active',
			count: 1
		});
	});

	it('counts only charges near the flagged amount, so other purchases stay out', () => {
		charge('Bigshop', ['2026-04-02'], 9.99);
		charge('Bigshop', ['2026-05-02'], 9.99);
		charge('Bigshop', ['2026-05-14'], 140);
		flagSubscription(db, idOf('Bigshop', '2026-05-02'), '1:month');
		expect(find('Bigshop')).toMatchObject({ count: 2, latest: 999, perYear: 11988 });
	});

	it('uses your frequency over the finder when both see the payee', () => {
		charge('Streamy', monthly(1, 6), 12.5);
		flagSubscription(db, idOf('Streamy', '2026-06-05'), '1:year');
		expect(find('Streamy')).toMatchObject({ manual: true, intervalLabel: 'Every year' });
	});

	it('shows a hidden one again, and flagging again changes the choice', () => {
		charge('Streamy', monthly(1, 6), 12.5);
		setHidden(db, 'streamy', true);
		flagSubscription(db, idOf('Streamy', '2026-06-05'), '1:month');
		expect(find('Streamy')).toMatchObject({ hidden: false, intervalLabel: 'Every month' });
		flagSubscription(db, idOf('Streamy', '2026-06-05'), '2:week');
		expect(find('Streamy')?.intervalLabel).toBe('Every 2 weeks');
	});

	it('lists a flagged charge that was entered from a schedule', () => {
		charge('Apple Bill', ['2026-06-09'], 10.07, { source: 'scheduled' });
		expect(find('Apple Bill')).toBeUndefined();
		flagSubscription(db, idOf('Apple Bill', '2026-06-09'), '1:month');
		expect(find('Apple Bill')).toMatchObject({ manual: true, latest: 1007 });
		expect(subscriptionStates(db, TODAY).get('apple bill')).toBe('flagged');
	});

	it('refuses a transfer, income or a charge with no payee', () => {
		db.prepare(
			`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source, approved)
			 VALUES (1, '2026-05-01', 'Employer', 100000, 'cleared', 'regular', 'file', 1)`
		).run();
		const id = db.prepare('SELECT MAX(id) FROM transactions').pluck().get() as number;
		expect(() => flagSubscription(db, id, '1:month')).toThrow();
		charge('Gym Pass', ['2026-05-20'], 30);
		expect(() => flagSubscription(db, idOf('Gym Pass', '2026-05-20'), '5:day')).toThrow();
	});

	it('unmarking removes a flag, and hides one the finder also finds', () => {
		charge('Gym Pass', ['2026-05-20'], 30);
		flagSubscription(db, idOf('Gym Pass', '2026-05-20'), '1:month');
		unflagSubscription(db, idOf('Gym Pass', '2026-05-20'), TODAY);
		expect(find('Gym Pass')).toBeUndefined();

		charge('Streamy', monthly(1, 6), 12.5);
		flagSubscription(db, idOf('Streamy', '2026-06-05'), '1:month');
		unflagSubscription(db, idOf('Streamy', '2026-06-05'), TODAY);
		expect(find('Streamy')).toMatchObject({ manual: false, hidden: true });
	});

	it('tells each row whether it is flagged, found or neither', () => {
		charge('Streamy', monthly(1, 6), 12.5);
		charge('Gym Pass', ['2026-05-20'], 30);
		charge('Cafe', ['2026-05-21'], 5);
		flagSubscription(db, idOf('Gym Pass', '2026-05-20'), '1:month');
		const states = subscriptionStates(db, TODAY);
		expect(states.get('streamy')).toBe('found');
		expect(states.get('gym pass')).toBe('flagged');
		expect(states.has('cafe')).toBe(false);
		const rows = transactionRows(db, { where: '1 = 1', params: [] });
		const sub = (p: string) => rows.find((r) => r.payee === p)?.subscription;
		expect(sub('Streamy')).toBe('found');
		expect(sub('Gym Pass')).toBe('flagged');
		expect(sub('Cafe')).toBeNull();
	});

	it('is one undo step each way', () => {
		charge('Gym Pass', ['2026-05-20'], 30);
		const id = idOf('Gym Pass', '2026-05-20');
		recordStep(db, 'Mark as subscription', () => flagSubscription(db, id, '1:month'));
		expect(find('Gym Pass')).toBeDefined();
		undo(db);
		expect(find('Gym Pass')).toBeUndefined();
	});
});
