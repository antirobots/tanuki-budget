/** Shared pots (D4), with a made-up household: me and Sam, a joint account split 60/40. */
import { beforeEach, describe, expect, it } from 'vitest';
import { monthBudget, startBudget, type MonthBudget } from './budget/budget.ts';
import { openDb, type DB } from './db/index.ts';
import { kindFor } from './inbox/importer.ts';
import { setSplit } from './inbox/actions.ts';
import {
	ensurePotCategories,
	potLines,
	potSummary,
	PotProblem,
	releaseOwed,
	setPotPrompt,
	sharePotBills,
	takePotMoneyOutOfStart
} from './pot.ts';

let db: DB;
let nextId = 1;
const ACCT = { chequing: 1, joint: 2 };
const CAT = { rta: 1, rent: 2, fun: 3 };
let POT = 0;

beforeEach(() => {
	db = openDb(':memory:');
	nextId = 1;
	// I plan 60% of the joint bills; Sam's share is 40%.
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Joint', 'cash', 1, 'pot', 'sam', 40);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Inflow', 0, 0), (2, 'Home', 0, 1);
		INSERT INTO categories (id, group_id, name, kind, account_id, sort) VALUES
		  (1, 1, 'Ready to Assign', 'ready_to_assign', NULL, 0),
		  (2, 2, 'Rent', 'regular', NULL, 0),
		  (3, 2, 'Fun', 'regular', NULL, 1);
	`);
	ensurePotCategories(db);
	POT = db.prepare(`SELECT id FROM categories WHERE kind = 'pot'`).pluck().get() as number;
});

function txn(
	account: number,
	date: string,
	amount: number,
	lines: [number | null, number][] = [],
	extra: { kind?: string; share?: number; peer?: number; person?: string } = {}
) {
	const id = nextId++;
	db.prepare(
		`INSERT INTO transactions (id, account_id, date, payee, amount, cleared, kind, partner_share,
		   transfer_peer_id, person_id, source) VALUES (?, ?, ?, 'x', ?, 'cleared', ?, ?, ?, ?, 'manual')`
	).run(
		id,
		account,
		date,
		amount,
		extra.kind ?? 'regular',
		extra.share ?? 0,
		extra.peer ?? null,
		extra.person ?? null
	);
	for (const [c, a] of lines)
		db.prepare(
			'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
		).run(id, c, a);
	return id;
}

function transfer(from: number, to: number, date: string, amount: number) {
	const a = nextId;
	db.pragma('foreign_keys = OFF');
	txn(from, date, -amount, [], { kind: 'transfer', peer: a + 1 });
	txn(to, date, amount, [], { kind: 'transfer', peer: a });
	db.pragma('foreign_keys = ON');
}

const bill = (date: string, amount: number, category = CAT.rent) =>
	txn(ACCT.joint, date, amount, [[category, amount - Math.ceil(amount * 0.4)]], {
		share: Math.ceil(amount * 0.4) // toward zero for a negative amount, like splitShare
	});
const contribution = (date: string, amount: number) =>
	txn(ACCT.joint, date, amount, [], { kind: 'partner_contribution', person: 'sam' });

const cat = (b: MonthBudget, id: number) =>
	b.groups.flatMap((g) => g.categories).find((c) => c.id === id)!;

/** Cash outside the pot always equals Ready to Assign plus every category's Available. */
function balances(b: MonthBudget) {
	const cash = db
		.prepare(`SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account_id = ? AND date < ?`)
		.pluck()
		.get(ACCT.chequing, '2027-01-01') as number;
	const inCategories = b.groups.flatMap((g) => g.categories).reduce((s, c) => s + c.available, 0);
	return { cash, budgeted: b.readyToAssign + inCategories };
}

/** October: my $2,000 and the $600 already in the joint account. Budget starts November. */
function startWithMoney() {
	txn(ACCT.chequing, '2026-10-01', 200000, [[CAT.rta, 200000]]);
	txn(ACCT.joint, '2026-10-01', 60000, [], { kind: 'opening' });
	startBudget(db, '2026-11');
}

describe('the pot category', () => {
	it('is created for each pot, in a Shared pots group next to the inflow', () => {
		const pot = db
			.prepare(
				`SELECT c.name, c.account_id, g.name AS grp, g.sort FROM categories c
				 JOIN category_groups g ON g.id = c.group_id WHERE c.kind = 'pot'`
			)
			.get();
		expect(pot).toEqual({ name: 'Joint', account_id: ACCT.joint, grp: 'Shared pots', sort: 1 });
		expect(db.prepare(`SELECT sort FROM category_groups WHERE name = 'Home'`).pluck().get()).toBe(
			2
		);
		ensurePotCategories(db); // only once
		expect(db.prepare(`SELECT COUNT(*) FROM categories WHERE kind = 'pot'`).pluck().get()).toBe(1);
	});
});

describe('budgeting a shared pot', () => {
	it("leaves what's in the pot out of Ready to Assign when the budget starts", () => {
		startWithMoney();
		expect(monthBudget(db, '2026-11').readyToAssign).toBe(200000);
		expect(cat(monthBudget(db, '2026-11'), POT).available).toBe(0);
	});

	it('charges your share of each bill and moves it into Owed to the pot', () => {
		startWithMoney();
		bill('2026-11-02', -100000); // rent: mine $600, Sam's $400
		const nov = monthBudget(db, '2026-11');
		expect(cat(nov, CAT.rent).activity).toBe(-60000);
		expect(cat(nov, POT).available).toBe(60000);
		expect(balances(nov).cash).toBe(balances(nov).budgeted);
	});

	it('your transfers in pay it down; going past it puts you ahead, carried into the next month', () => {
		startWithMoney();
		bill('2026-11-02', -100000);
		transfer(ACCT.chequing, ACCT.joint, '2026-11-05', 50000);
		expect(cat(monthBudget(db, '2026-11'), POT).available).toBe(10000);
		transfer(ACCT.chequing, ACCT.joint, '2026-11-20', 30000);
		const nov = monthBudget(db, '2026-11');
		expect(cat(nov, POT).available).toBe(-20000); // $200 ahead
		expect(nov.readyToAssign).toBe(200000);
		expect(balances(nov).cash).toBe(balances(nov).budgeted);
		bill('2026-12-02', -100000);
		expect(cat(monthBudget(db, '2026-12'), POT).available).toBe(40000);
	});

	it("the partner's deposits change nothing in your budget", () => {
		startWithMoney();
		const before = monthBudget(db, '2026-11');
		contribution('2026-11-10', 100000);
		const after = monthBudget(db, '2026-11');
		expect(after.readyToAssign).toBe(before.readyToAssign);
		expect(cat(after, POT).available).toBe(cat(before, POT).available);
	});

	it('money taken back out of the pot adds to what you owe it', () => {
		startWithMoney();
		transfer(ACCT.joint, ACCT.chequing, '2026-11-08', 25000);
		const nov = monthBudget(db, '2026-11');
		expect(cat(nov, POT).available).toBe(25000);
		expect(balances(nov).cash).toBe(balances(nov).budgeted);
	});

	it('a refund into the pot gives your share back', () => {
		startWithMoney();
		bill('2026-11-02', -100000);
		bill('2026-11-09', 10000); // $100 back: mine $60
		const nov = monthBudget(db, '2026-11');
		expect(cat(nov, CAT.rent).activity).toBe(-54000);
		expect(cat(nov, POT).available).toBe(54000);
	});
});

describe('release, the prompt and the summary', () => {
	it('release moves what you owe back to Ready to Assign', () => {
		startWithMoney();
		bill('2026-11-02', -100000);
		transfer(ACCT.chequing, ACCT.joint, '2026-11-05', 50000);
		expect(releaseOwed(db, ACCT.joint, '2026-11-25')).toBe(10000);
		const nov = monthBudget(db, '2026-11');
		expect(cat(nov, POT).available).toBe(0);
		expect(nov.readyToAssign).toBe(210000);
		expect(balances(nov).cash).toBe(balances(nov).budgeted);
		expect(() => releaseOwed(db, ACCT.joint, '2026-11-25')).toThrow(PotProblem);
	});

	it('can only release what you owe, and only once the budget has started', () => {
		expect(() => releaseOwed(db, ACCT.joint, '2026-11-25')).toThrow(PotProblem);
		expect(() => releaseOwed(db, ACCT.chequing, '2026-11-25')).toThrow(PotProblem);
	});

	it('prompts once Owed passes the threshold, never without one', () => {
		startWithMoney();
		bill('2026-11-02', -100000);
		expect(potLines(db, '2026-11-25')).toEqual([
			{ accountId: ACCT.joint, owed: 60000, overPrompt: false }
		]);
		setPotPrompt(db, ACCT.joint, 50000);
		expect(potLines(db, '2026-11-25')[0].overPrompt).toBe(true);
		setPotPrompt(db, ACCT.joint, null);
		expect(potLines(db, '2026-11-25')[0].overPrompt).toBe(false);
		expect(() => setPotPrompt(db, ACCT.joint, 0)).toThrow(PotProblem);
	});

	it("shows this month's bills with your share, and who put in what", () => {
		startWithMoney();
		bill('2026-11-02', -100000);
		transfer(ACCT.chequing, ACCT.joint, '2026-11-05', 50000);
		contribution('2026-11-10', 30000);
		const s = potSummary(db, ACCT.joint, '2026-11-25');
		expect(s).toMatchObject({ yourPct: 60, owed: 10000, partnerName: 'Sam', since: '2026-11-01' });
		expect(s.bills.map((b) => [b.amount, b.yours])).toEqual([[-100000, -60000]]);
		expect(s.contributions).toEqual([
			{ name: 'Me', isYou: true, month: 50000, sinceStart: 50000 },
			{ name: 'Sam', isYou: false, month: 30000, sinceStart: 30000 }
		]);
	});
});

describe('new bank rows and the share chip', () => {
	const joint = {
		id: 2,
		on_budget: 1,
		role: 'pot' as const,
		partner_id: 'sam',
		partner_share_pct: 40
	};

	it('a payment out of the pot is a bill at your planning share; money in is a contribution', () => {
		expect(kindFor(joint, -10001)).toEqual({
			kind: 'regular',
			personId: null,
			partnerShare: -4000
		});
		expect(kindFor(joint, 5000)).toMatchObject({ kind: 'partner_contribution', personId: 'sam' });
	});

	it('a one-off can be all mine or none of mine', () => {
		startWithMoney();
		const id = bill('2026-11-02', -10000);
		setSplit(db, id, 'mine');
		expect(cat(monthBudget(db, '2026-11'), CAT.rent).activity).toBe(-10000);
		setSplit(db, id, 'theirs');
		expect(cat(monthBudget(db, '2026-11'), CAT.rent).activity).toBe(0);
		expect(cat(monthBudget(db, '2026-11'), POT).available).toBe(0);
	});
});

describe('turning on pots for an existing budget', () => {
	it('shares the old bills and takes what was in the pot out of Ready to Assign', () => {
		db.prepare(`DELETE FROM categories WHERE kind = 'pot'`).run();
		db.prepare(`UPDATE accounts SET role = NULL, partner_id = NULL WHERE id = 2`).run();
		txn(ACCT.chequing, '2026-10-01', 200000, [[CAT.rta, 200000]]);
		txn(ACCT.joint, '2026-10-01', 60000, [[CAT.rta, 60000]]);
		txn(ACCT.joint, '2026-11-02', -10001, [
			[CAT.rent, -8001],
			[CAT.fun, -2000]
		]);
		startBudget(db, '2026-11');
		expect(monthBudget(db, '2026-11').readyToAssign).toBe(260000);

		db.prepare(`UPDATE accounts SET role = 'pot', partner_id = 'sam' WHERE id = 2`).run();
		ensurePotCategories(db);
		sharePotBills(db);
		takePotMoneyOutOfStart(db);
		const pot = db.prepare(`SELECT id FROM categories WHERE kind = 'pot'`).pluck().get() as number;
		const nov = monthBudget(db, '2026-11');
		expect(nov.readyToAssign).toBe(200000);
		// $100.01: Sam's 40% is $40.00, mine $60.01, kept in proportion over the two lines.
		expect(cat(nov, CAT.rent).activity + cat(nov, CAT.fun).activity).toBe(-6001);
		expect(cat(nov, CAT.rent).activity).toBe(-4801);
		expect(cat(nov, pot).available).toBe(6001);
	});
});
