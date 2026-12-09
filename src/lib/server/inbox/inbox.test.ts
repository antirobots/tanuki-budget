/** Import and inbox behaviour, with a made-up household: me, partner Sam. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from '../db/index.ts';
import {
	approve,
	approveReady,
	LinesDontAddUp,
	makeTransfer,
	NeedsCategory,
	readyIds,
	resolveDuplicate,
	setLines,
	setSplit,
	undoTransfer
} from './actions.ts';
import { assignAccount, receiveFiles } from './importer.ts';
import { enterDue, listSchedules, nextDate, saveSchedule, ScheduleProblem } from '../scheduled.ts';
import { addTransaction, clearedBalance, EntryProblem, reconcile } from '../entry.ts';
import { importStatus, inboxCount, inboxRows } from './queries.ts';
import { PayeeSuggester, payeeKey, tidyName } from './payees.ts';
import { applyToInbox, deleteRule, listRules, ruleFor, RuleProblem, saveRule } from './rules.ts';
import { knownPayees } from '../entry.ts';

let db: DB;
const ACCT = { chequing: 1, card: 2, joint: 3, loan: 4, savings: 5 };
const CAT = { groceries: 1, fun: 2 };

function setup() {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Card', 'credit', 1, 'split', 'sam', 50),
		  (3, 'Joint', 'cash', 1, 'pot', 'sam', 50),
		  (4, 'Loan', 'loan', 0, NULL, NULL, NULL),
		  (5, 'Savings', 'cash', 1, NULL, NULL, NULL);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Everyday', 0, 1);
		INSERT INTO categories (id, group_id, name, sort) VALUES (1, 1, 'Groceries', 1), (2, 1, 'Fun', 2);
	`);
	// History: Costco is always groceries; "Cinema" once was fun.
	for (const [date, payee, amount, cat] of [
		['2026-01-03', 'Costco', -5000, CAT.groceries],
		['2026-01-10', 'Costco', -6000, CAT.groceries],
		['2026-01-12', 'Cinema', -2000, CAT.fun],
		['2026-02-01', 'Hardware Store', -3333, CAT.fun]
	] as const) {
		const id = db
			.prepare(
				`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source)
				 VALUES (1, ?, ?, ?, 'cleared', 'regular', 'manual')`
			)
			.run(date, payee, amount).lastInsertRowid;
		db.prepare(
			'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
		).run(id, cat, amount);
	}
}

const enc = (s: string) => new TextEncoder().encode(s);
type Row = [date: string, amount: string, name: string, fitid: string];
function ofx(acct: string, rows: Row[], balance?: string, card = false) {
	const tx = rows
		.map(
			([d, a, n, f]) =>
				`<STMTTRN><TRNTYPE>X<DTPOSTED>${d.replaceAll('-', '')}<TRNAMT>${a}<FITID>${f}<NAME>${n}</STMTTRN>`
		)
		.join('\n');
	const rs = card ? 'CCSTMTRS' : 'STMTRS';
	const bal = balance ? `<LEDGERBAL><BALAMT>${balance}<DTASOF>20260331</LEDGERBAL>` : '';
	return {
		name: `${acct}.qfx`,
		bytes: enc(
			`OFXHEADER:100\n<OFX><${rs}><ACCTID>${acct}<BANKTRANLIST>\n${tx}\n</BANKTRANLIST>${bal}</${rs}></OFX>`
		)
	};
}

/** Import files, assigning accounts the first time by account number. */
function upload(files: { name: string; bytes: Uint8Array }[], accounts: Record<string, number>) {
	const batch = receiveFiles(db, files);
	const waiting = db
		.prepare(
			`SELECT id, account_ref FROM import_files WHERE batch = ? AND status = 'needs_account'`
		)
		.all(batch) as { id: number; account_ref: string }[];
	for (const w of waiting) assignAccount(db, w.id, accounts[w.account_ref]);
	return db.prepare('SELECT * FROM import_files WHERE batch = ?').all(batch) as Record<
		string,
		unknown
	>[];
}

const inbox = () =>
	db
		.prepare(
			`SELECT t.id, t.account_id, t.date, t.payee, t.amount, t.kind, t.partner_share, t.review,
			        t.person_id, t.cleared, t.duplicate_of,
			        (SELECT category_id FROM transaction_lines l WHERE l.transaction_id = t.id) AS category,
			        (SELECT SUM(amount) FROM transaction_lines l WHERE l.transaction_id = t.id) AS line_total
			 FROM transactions t WHERE approved = 0 ORDER BY date, id`
		)
		.all() as Record<string, unknown>[];

beforeEach(setup);

describe('payee names', () => {
	it('builds the same key for the same merchant', () => {
		expect(payeeKey('AMZN Mktp CA*5988J12D2 TORONTO')).toBe('amzn mktp ca');
		expect(payeeKey('AMZN Mktp CA*5D8DU1OM1 TORONTO')).toBe('amzn mktp ca');
		expect(payeeKey('SQ *CORNER CAFE CO Springfield')).toBe('corner cafe co');
		expect(payeeKey('SHOPPERS DRUG MART #22 SPRINGFIELD')).toBe('shoppers drug mart');
		expect(payeeKey('IC_7M.X6W_06')).toBe('ic_7m.x6w_06');
	});

	it('tidies shouting names and drops store numbers', () => {
		expect(tidyName('SHOPPERS DRUG MART #22 SPRINGFIELD')).toBe('Shoppers Drug Mart Springfield');
		expect(tidyName('7-ELEVEN STORE 37856')).toBe('7-Eleven Store');
		expect(tidyName('Porkbun.Com')).toBe('Porkbun.Com');
	});
});

describe('importing bank files', () => {
	it('asks for the account once, then remembers it', () => {
		const first = upload([ofx('111', [['2026-03-01', '-10.00', 'CINEMA', 'a']])], { '111': 1 });
		expect(first[0]).toMatchObject({ status: 'imported', account_id: 1, added: 1 });
		const batch = receiveFiles(db, [ofx('111', [['2026-03-02', '-11.00', 'CINEMA', 'b']])]);
		expect(db.prepare('SELECT status FROM import_files WHERE batch = ?').pluck().get(batch)).toBe(
			'imported'
		);
	});

	it('skips rows it already has', () => {
		const f = ofx('111', [['2026-03-01', '-10.00', 'CINEMA', 'a']]);
		upload([f], { '111': 1 });
		const again = upload([f], { '111': 1 });
		expect(again[0]).toMatchObject({ added: 0, skipped: 1 });
		expect(inbox()).toHaveLength(1);
	});

	it('recognises rows the bank renumbered since the last download', () => {
		upload(
			[
				ofx('111', [
					['2026-03-01', '-10.00', 'CINEMA', 'a1'],
					['2026-03-02', '-4.50', 'COFFEE', 'b1'],
					['2026-03-04', '-4.50', 'COFFEE', 'c1']
				])
			],
			{ '111': 1 }
		);
		// Same three charges with new IDs (one now dated a day later), plus one new charge.
		const again = upload(
			[
				ofx('111', [
					['2026-03-02', '-10.00', 'CINEMA', 'a2'],
					['2026-03-02', '-4.50', 'COFFEE', 'b2'],
					['2026-03-04', '-4.50', 'COFFEE', 'c2'],
					['2026-03-05', '-4.50', 'COFFEE', 'd2']
				])
			],
			{ '111': 1 }
		);
		expect(again[0]).toMatchObject({ added: 1, skipped: 3 });
		expect(
			db.prepare('SELECT date, bank_ref FROM transactions WHERE source = ? ORDER BY id').all('file')
		).toEqual([
			{ date: '2026-03-01', bank_ref: 'fitid:a2' },
			{ date: '2026-03-02', bank_ref: 'fitid:b2' },
			{ date: '2026-03-04', bank_ref: 'fitid:c2' },
			{ date: '2026-03-05', bank_ref: 'fitid:d2' }
		]);
	});

	it('links to an existing transaction instead of adding it twice, and learns the name', () => {
		const r = upload([ofx('111', [['2026-01-11', '-60.00', 'COSTCO WHOLESALE W100', 'x']])], {
			'111': 1
		});
		expect(r[0]).toMatchObject({ added: 0, matched: 1 });
		expect(inbox()).toHaveLength(0);
		expect(db.prepare('SELECT payee FROM payee_aliases').pluck().all()).toEqual(['Costco']);
	});

	it('suggests payee and category from history; unknown payees need a person', () => {
		upload(
			[
				ofx('111', [
					['2026-03-01', '-70.00', 'COSTCO WHOLESALE W100 SPRINGFIELD', 'a'],
					['2026-03-02', '-20.00', 'CINEMA PLEX', 'b'],
					['2026-03-03', '-5.00', 'NEW PLACE 123', 'c']
				])
			],
			{ '111': 1 }
		);
		expect(inbox().map((t) => [t.payee, t.category, t.review])).toEqual([
			['Costco', CAT.groceries, null],
			// Seen once only: suggested, but not confident.
			['Cinema', CAT.fun, 'new_payee'],
			['New Place', null, 'new_payee']
		]);
	});

	it('shares purchases on a split account and recognises the partner paying', () => {
		upload(
			[
				ofx(
					'222',
					[
						['2026-03-01', '-2.23', 'COSTCO', 'a'],
						['2026-03-05', '100.00', 'PAYMENT THANK YOU', 'b']
					],
					undefined,
					true
				)
			],
			{ '222': ACCT.card }
		);
		const [buy, pay] = inbox();
		expect(buy).toMatchObject({ amount: -223, partner_share: -111, line_total: -112 });
		expect(pay).toMatchObject({ kind: 'partner_payment', person_id: 'sam', review: null });
	});

	it('pairs a transfer between two of your accounts, even from a split account payment', () => {
		upload(
			[
				ofx('111', [['2026-03-04', '-100.00', 'BILL PAYMENT CARD', 'a']]),
				ofx('222', [['2026-03-05', '100.00', 'PAYMENT THANK YOU', 'b']], undefined, true),
				ofx('555', [['2026-03-06', '250.00', 'DEPOSIT', 'c']])
			],
			{ '111': 1, '222': ACCT.card, '555': ACCT.savings }
		);
		const rows = inbox();
		expect(rows.map((t) => [t.payee, t.kind, t.line_total])).toEqual([
			['Transfer: Card', 'transfer', null],
			['Transfer: Chequing', 'transfer', null],
			['Deposit', 'regular', 25000]
		]);
	});

	it('removes a pending row the bank replaced, and clears one that went through', () => {
		const head =
			'transaction_date,account_name,transaction_type,status,merchant,amount,currency,notes,category,tags\n';
		const csv = (body: string) => ({ name: 'card.csv', bytes: enc(head + body) });
		upload(
			[
				csv(
					'2026-03-02,Visa,Purchase,Pending,Cafe,-5.00,CAD,,,\n2026-03-01,Visa,Purchase,Pending,Gas,-40.00,CAD,,,\n'
				)
			],
			{ Visa: 5 }
		);
		upload(
			[
				csv(
					'2026-03-02,Visa,Purchase,Completed,Cafe,-6.00,CAD,,,\n2026-03-01,Visa,Purchase,Completed,Gas,-40.00,CAD,,,\n'
				)
			],
			{ Visa: 5 }
		);
		expect(inbox().map((t) => [t.payee, t.amount, t.cleared])).toEqual([
			['Gas', -4000, 'cleared'],
			['Cafe', -600, 'cleared']
		]);
	});

	it('flags the same rows downloaded in another format as possible duplicates', () => {
		upload([ofx('111', [['2026-03-01', '-9.95', 'FEE', 'a']])], { '111': 1 });
		const csv = {
			name: 'cibc.csv',
			bytes: enc('2026-03-01,FEE,9.95,\n')
		};
		const batch = receiveFiles(db, [csv]);
		const fileId = db
			.prepare('SELECT id FROM import_files WHERE batch = ?')
			.pluck()
			.get(batch) as number;
		assignAccount(db, fileId, 1);
		const [first, second] = inbox();
		expect(second).toMatchObject({ review: 'possible_duplicate', duplicate_of: first.id });
		resolveDuplicate(db, second.id as number, true);
		expect(inbox()).toHaveLength(1);
	});

	it("checks the file's balance against Tanuki's, either sign for cards", () => {
		const r = upload([ofx('222', [['2026-03-01', '-10.00', 'COSTCO', 'a']], '-10.00', true)], {
			'222': ACCT.card
		});
		expect(r[0]).toMatchObject({ bank_balance: -1000, tanuki_balance: -1000, balance_ok: 1 });
		const wrong = upload([ofx('111', [['2026-03-01', '-1.00', 'COSTCO', 'z']], '5.00')], {
			'111': 1
		});
		expect(wrong[0]).toMatchObject({ balance_ok: 0 });
	});

	it('reports files it cannot read', () => {
		const batch = receiveFiles(db, [{ name: 'notes.txt', bytes: enc('hello,world\n1,2\n') }]);
		expect(
			db.prepare('SELECT status, error FROM import_files WHERE batch = ?').get(batch)
		).toMatchObject({
			status: 'failed'
		});
	});
});

describe("the last upload's receipt", () => {
	const shown = () => importStatus(db).filter((f) => f.status !== 'needs_account');

	it('stays while its rows wait, and goes once they are approved', () => {
		upload([ofx('111', [['2026-03-02', '-11.00', 'CINEMA', 'b']])], { '111': ACCT.chequing });
		expect(shown()).toHaveLength(1);
		expect(shown()[0].uploadedAt).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
		db.prepare(`UPDATE transactions SET approved = 1`).run();
		expect(shown()).toHaveLength(0);
	});

	it('stays while the balance disagrees with the bank', () => {
		upload([ofx('111', [['2026-03-02', '-11.00', 'CINEMA', 'b']], '999.00')], {
			'111': ACCT.chequing
		});
		db.prepare(`UPDATE transactions SET approved = 1`).run();
		expect(shown()).toHaveLength(1);
	});

	it('stays when a file could not be read', () => {
		receiveFiles(db, [{ name: 'notes.txt', bytes: enc('hello,world\n1,2\n') }]);
		expect(shown()[0].status).toBe('failed');
	});
});

describe('approving', () => {
	beforeEach(() => {
		upload(
			[
				ofx(
					'222',
					[
						['2026-03-01', '-70.00', 'COSTCO W100', 'a'],
						['2026-03-02', '-5.00', 'NEW PLACE', 'b'],
						['2026-03-03', '50.00', 'PAYMENT', 'c']
					],
					undefined,
					true
				)
			],
			{ '222': ACCT.card }
		);
	});

	it('"Approve all ready" leaves rows that need a person', () => {
		expect(approveReady(db)).toBe(2);
		expect(inbox().map((t) => t.payee)).toEqual(['New Place']);
	});

	it('remembers the name and category you chose', () => {
		const id = inbox()[1].id as number;
		approve(db, id, { payee: 'Corner Shop', categoryId: CAT.fun });
		upload([ofx('222', [['2026-03-09', '-5.00', 'NEW PLACE', 'd']], undefined, true)], {
			'222': ACCT.card
		});
		const again = inbox().find((t) => t.date === '2026-03-09')!;
		// Learned the name; one categorised use isn't enough history to be confident.
		expect(again).toMatchObject({ payee: 'Corner Shop', category: CAT.fun, review: 'new_payee' });
		expect(readyIds(db)).not.toContain(again.id);
	});

	it('changes the share with the split chip', () => {
		const id = inbox()[0].id as number;
		setSplit(db, id, 'mine');
		expect(inbox()[0]).toMatchObject({ partner_share: 0, line_total: -7000 });
		setSplit(db, id, 'theirs');
		expect(inbox()[0]).toMatchObject({ partner_share: -7000, line_total: 0 });
		setSplit(db, id, 'default');
		expect(inbox()[0]).toMatchObject({ partner_share: -3500, line_total: -3500 });
	});

	it('spreads one purchase over several categories', () => {
		const id = inbox()[0].id as number; // -$70.00 on the shared card: -$35.00 is mine
		const lines = () =>
			db
				.prepare(
					'SELECT category_id, amount FROM transaction_lines WHERE transaction_id = ? ORDER BY id'
				)
				.all(id);
		expect(() => setLines(db, id, [{ categoryId: CAT.groceries, amount: -2000 }])).toThrow(
			LinesDontAddUp
		);
		setLines(db, id, [
			{ categoryId: CAT.groceries, amount: -2000 },
			{ categoryId: CAT.fun, amount: -1500 }
		]);
		expect(lines()).toEqual([
			{ category_id: CAT.groceries, amount: -2000 },
			{ category_id: CAT.fun, amount: -1500 }
		]);
		// Changing the share keeps the parts in proportion.
		setSplit(db, id, 'mine');
		expect(lines()).toEqual([
			{ category_id: CAT.groceries, amount: -4000 },
			{ category_id: CAT.fun, amount: -3000 }
		]);
		setSplit(db, id, { partnerPct: 33 });
		const parts = lines() as { amount: number }[];
		expect(parts.map((l) => l.amount)).toEqual([-2680, -2010]);
	});
});

describe('importing from an account page', () => {
	it('puts the file in that account and remembers it', () => {
		receiveFiles(db, [ofx('999', [['2026-03-01', '-10.00', 'CINEMA', 'a']])], {
			accountId: ACCT.savings
		});
		expect(inbox()).toMatchObject([{ account_id: ACCT.savings, amount: -1000 }]);
		const batch = receiveFiles(db, [ofx('999', [['2026-03-02', '-11.00', 'CINEMA', 'b']])]);
		expect(
			db.prepare('SELECT account_id FROM import_files WHERE batch = ?').pluck().get(batch)
		).toBe(ACCT.savings);
	});

	it('refuses a file that belongs to a different account', () => {
		upload([ofx('111', [['2026-03-01', '-10.00', 'CINEMA', 'a']])], { '111': ACCT.chequing });
		const batch = receiveFiles(db, [ofx('111', [['2026-03-05', '-12.00', 'CINEMA', 'c']])], {
			accountId: ACCT.savings
		});
		expect(db.prepare('SELECT status, error FROM import_files WHERE batch = ?').get(batch)).toEqual(
			{
				status: 'failed',
				error: 'This file is from Chequing, not this account.'
			}
		);
		expect(inbox()).toHaveLength(1);
	});
});

describe('marking a transfer by hand', () => {
	const row = (date: string) =>
		db.prepare('SELECT * FROM transactions WHERE date = ? ORDER BY id').all(date) as Record<
			string,
			unknown
		>[];
	const lines = (id: unknown) =>
		db
			.prepare('SELECT category_id, amount FROM transaction_lines WHERE transaction_id = ?')
			.all(id);

	it('joins the other side when Tanuki already has it', () => {
		upload([ofx('111', [['2026-03-10', '-200.00', 'INTERNET TRANSFER', 'a']])], { '111': 1 });
		// Approved as ordinary spending before the other side arrived, so it isn't paired
		// automatically.
		approve(db, row('2026-03-10')[0].id as number, { categoryId: CAT.fun });
		upload([ofx('555', [['2026-03-12', '200.00', 'PAYMENT THANK YOU', 'b']])], {
			'555': ACCT.savings
		});
		const [out] = row('2026-03-10');
		makeTransfer(db, out.id as number, ACCT.savings);
		const [into] = row('2026-03-12');
		expect(row('2026-03-10')[0]).toMatchObject({
			kind: 'transfer',
			transfer_peer_id: into.id,
			payee: 'Transfer: Savings'
		});
		expect(into).toMatchObject({
			kind: 'transfer',
			transfer_peer_id: out.id,
			payee: 'Transfer: Chequing'
		});
		expect(lines(out.id)).toEqual([]);
		expect(readyIds(db)).toEqual([into.id]);
	});

	it("adds the other side when it isn't there yet, and a later download links to it", () => {
		upload([ofx('111', [['2026-03-10', '-200.00', 'INTERNET TRANSFER', 'a']])], { '111': 1 });
		const [out] = row('2026-03-10');
		makeTransfer(db, out.id as number, ACCT.card);
		const added = row('2026-03-10')[1];
		expect(added).toMatchObject({
			account_id: ACCT.card,
			amount: 20000,
			kind: 'transfer',
			approved: 1,
			cleared: 'uncleared'
		});
		// The card's statement shows the payment two days later: no new row.
		const r = upload([ofx('222', [['2026-03-12', '200.00', 'PAYMENT', 'p']], undefined, true)], {
			'222': ACCT.card
		});
		expect(r[0]).toMatchObject({ added: 0, matched: 1 });
		expect(
			db.prepare('SELECT bank_ref, cleared FROM transactions WHERE id = ?').get(added.id)
		).toEqual({
			bank_ref: 'fitid:p',
			cleared: 'cleared'
		});
	});

	it('a payment into a tracking account (a loan) is spending and needs a category', () => {
		upload([ofx('111', [['2026-03-10', '-76.89', 'REF-31D33A1EF62', 'a']])], { '111': 1 });
		const [out] = row('2026-03-10');
		makeTransfer(db, out.id as number, ACCT.loan);
		expect(lines(out.id)).toEqual([{ category_id: null, amount: -7689 }]);
		expect(readyIds(db)).not.toContain(out.id);
		approve(db, out.id as number, { categoryId: CAT.fun });
		expect(lines(out.id)).toEqual([{ category_id: CAT.fun, amount: -7689 }]);
		expect(
			db.prepare('SELECT SUM(amount) FROM transactions WHERE account_id = ?').pluck().get(ACCT.loan)
		).toBe(7689);
	});

	it('"Not a transfer" puts both sides back, removing a side Tanuki added', () => {
		upload([ofx('111', [['2026-03-10', '-200.00', 'INTERNET TRANSFER', 'a']])], { '111': 1 });
		const [out] = row('2026-03-10');
		makeTransfer(db, out.id as number, ACCT.card);
		undoTransfer(db, out.id as number);
		expect(row('2026-03-10')).toHaveLength(1);
		expect(row('2026-03-10')[0]).toMatchObject({
			kind: 'regular',
			transfer_peer_id: null,
			approved: 0,
			review: 'new_payee'
		});
		expect(lines(out.id)).toEqual([{ category_id: null, amount: -20000 }]);
	});

	it("undoing an automatic pairing on a shared card makes the payment the partner's again", () => {
		upload(
			[
				ofx('111', [['2026-03-10', '-50.00', 'PAYMENT RBC', 'a']]),
				ofx('222', [['2026-03-11', '50.00', 'PAYMENT THANK YOU', 'b']], undefined, true)
			],
			{ '111': 1, '222': ACCT.card }
		);
		const into = row('2026-03-11')[0];
		expect(into.kind).toBe('transfer');
		undoTransfer(db, into.id as number);
		expect(row('2026-03-11')[0]).toMatchObject({ kind: 'partner_payment', person_id: 'sam' });
		expect(row('2026-03-10')[0]).toMatchObject({ kind: 'regular', approved: 0 });
	});
});

describe('a category is needed before approving', () => {
	it("won't approve budget money without a category, and keeps showing it until it has one", () => {
		upload([ofx('111', [['2026-03-10', '-12.00', 'NEW SHOP', 'a']])], { '111': 1 });
		const id = inboxRows(db)[0].id;
		expect(() => approve(db, id)).toThrow(NeedsCategory);
		// Approved some other way (or before this rule) but still uncategorised: it stays.
		db.prepare('UPDATE transactions SET approved = 1 WHERE id = ?').run(id);
		expect(inboxRows(db).map((r) => r.id)).toEqual([id]);
		expect(inboxCount(db)).toBe(1);
		approve(db, id, { categoryId: CAT.fun });
		expect(inboxCount(db)).toBe(0);
	});

	it('counts spending with no category line at all (from an old import) as uncategorised', () => {
		upload([ofx('111', [['2026-03-10', '-12.00', 'OLD SHOP', 'a']])], { '111': 1 });
		const id = inboxRows(db)[0].id;
		db.prepare('DELETE FROM transaction_lines WHERE transaction_id = ?').run(id);
		expect(() => approve(db, id)).toThrow(NeedsCategory);
		db.prepare('UPDATE transactions SET approved = 1 WHERE id = ?').run(id);
		expect(inboxRows(db).map((r) => r.id)).toEqual([id]);
		approve(db, id, { categoryId: CAT.fun });
		expect(inboxCount(db)).toBe(0);
	});
});

describe('transfers learned from history', () => {
	const rows = (account: number) =>
		db
			.prepare('SELECT * FROM transactions WHERE account_id = ? ORDER BY date, id')
			.all(account) as Record<string, unknown>[];

	/** A month of history: "WEB TFR SAVINGS" from chequing was a transfer to savings. */
	function history() {
		upload(
			[
				ofx('111', [['2026-03-02', '-50.00', 'WEB TFR SAVINGS', 'h1']]),
				ofx('555', [['2026-03-02', '50.00', 'FROM CHEQUING', 'h2']])
			],
			{ '111': 1, '555': ACCT.savings }
		);
		approveReady(db);
	}

	it('makes a new row a transfer and adds the other side when that download is still to come', () => {
		history();
		upload([ofx('111', [['2026-04-02', '-75.00', 'WEB TFR SAVINGS', 'n1']])], { '111': 1 });
		const out = rows(1).at(-1)!;
		const into = rows(ACCT.savings).at(-1)!;
		expect(out).toMatchObject({ kind: 'transfer', transfer_peer_id: into.id, review: null });
		expect(into).toMatchObject({ amount: 7500, source: 'manual', transfer_peer_id: out.id });
		expect(readyIds(db)).toEqual([out.id]);
		// The savings download then links to the side Tanuki added, not a new row.
		upload([ofx('555', [['2026-04-03', '75.00', 'FROM CHEQUING', 'n2']])], { '555': ACCT.savings });
		expect(rows(ACCT.savings)).toHaveLength(2);
	});

	it('joins the other side even when it was already approved', () => {
		history();
		upload([ofx('555', [['2026-04-02', '75.00', 'DEPOSIT', 'n2']])], { '555': ACCT.savings });
		const deposit = rows(ACCT.savings).at(-1)!;
		approve(db, deposit.id as number, { categoryId: CAT.fun });
		upload([ofx('111', [['2026-04-03', '-75.00', 'WEB TFR SAVINGS', 'n1']])], { '111': 1 });
		expect(rows(1).at(-1)).toMatchObject({ kind: 'transfer', transfer_peer_id: deposit.id });
		expect(rows(ACCT.savings)).toHaveLength(2);
	});

	it("leaves a description alone when it hasn't mostly meant a transfer", () => {
		history();
		upload([ofx('111', [['2026-03-20', '-20.00', 'WEB TFR SAVINGS', 'x1']])], { '111': 1 });
		// You said this one wasn't a transfer: now only half of them were.
		const x = rows(1).at(-1)!;
		undoTransfer(db, x.id as number);
		approve(db, x.id as number, { categoryId: CAT.fun });
		upload([ofx('111', [['2026-04-02', '-30.00', 'WEB TFR SAVINGS', 'x2']])], { '111': 1 });
		expect(rows(1).at(-1)).toMatchObject({ kind: 'regular' });
	});

	it('approving one side of a transfer approves the other', () => {
		upload(
			[
				ofx('111', [['2026-03-04', '-100.00', 'BILL PAYMENT', 'a']]),
				ofx('555', [['2026-03-05', '100.00', 'DEPOSIT', 'b']])
			],
			{ '111': 1, '555': ACCT.savings }
		);
		approve(db, rows(1).at(-1)!.id as number);
		expect(rows(ACCT.savings).at(-1)).toMatchObject({ approved: 1 });
		expect(inboxCount(db)).toBe(0);
	});
});

describe('scheduled transactions', () => {
	const scheduled = () =>
		db
			.prepare(
				`SELECT t.date, t.payee, t.amount, t.partner_share, t.cleared, t.bank_ref, t.approved,
				        (SELECT SUM(amount) FROM transaction_lines l WHERE l.transaction_id = t.id) AS line
				 FROM transactions t WHERE source = 'scheduled' ORDER BY date`
			)
			.all() as Record<string, unknown>[];

	it('works out the next date, keeping a monthly one on its day', () => {
		expect(nextDate('2026-01-31', 1, 'month', 31)).toBe('2026-02-28');
		expect(nextDate('2026-02-28', 1, 'month', 31)).toBe('2026-03-31');
		expect(nextDate('2026-12-20', 2, 'week', null)).toBe('2027-01-03');
		expect(nextDate('2024-02-29', 1, 'year', 29)).toBe('2025-02-28');
	});

	it('is entered on its date as pending, and moves on to the next', () => {
		saveSchedule(db, {
			accountId: ACCT.chequing,
			nextDate: '2026-03-27',
			payee: 'Music Service',
			amount: -1199,
			categoryId: CAT.fun,
			every: 1,
			unit: 'month'
		});
		expect(enterDue(db, '2026-03-26')).toBe(0);
		// Catching up after a while away: one for each date that has passed.
		expect(enterDue(db, '2026-04-30')).toBe(2);
		expect(scheduled()).toMatchObject([
			{ date: '2026-03-27', amount: -1199, cleared: 'uncleared', approved: 1, line: -1199 },
			{ date: '2026-04-27' }
		]);
		expect(db.prepare('SELECT next_date FROM scheduled_transactions').pluck().get()).toBe(
			'2026-05-27'
		);
	});

	it("is matched to the bank's row, a few days off and for a bill that varies", () => {
		for (const [payee, amount] of [
			['Music Service', -1199],
			['Phone Co', -6000]
		] as const)
			saveSchedule(db, {
				accountId: ACCT.chequing,
				nextDate: '2026-03-10',
				payee,
				amount,
				categoryId: CAT.fun,
				every: 1,
				unit: 'once'
			});
		enterDue(db, '2026-03-10');
		// The phone bill came in higher, under the bank's own name for it (already learned).
		new PayeeSuggester(db).learn('PHONECO MOBILE', 'Phone Co', true);
		upload(
			[
				ofx('111', [
					['2026-03-14', '-11.99', 'MUSIC SVC', 'm'],
					['2026-03-12', '-64.50', 'PHONECO MOBILE', 'p']
				])
			],
			{ '111': ACCT.chequing }
		);
		expect(scheduled()).toMatchObject([
			{ payee: 'Music Service', amount: -1199, bank_ref: 'fitid:m', cleared: 'cleared' },
			{ payee: 'Phone Co', amount: -6450, line: -6450, bank_ref: 'fitid:p' }
		]);
		// Nothing was added twice, and one-offs are done.
		expect(inbox()).toEqual([]);
		expect(db.prepare('SELECT COUNT(*) FROM scheduled_transactions').pluck().get()).toBe(0);
	});

	it("takes the account's usual share on a shared card, and needs a category in the budget", () => {
		expect(() =>
			saveSchedule(db, {
				accountId: ACCT.card,
				nextDate: '2026-03-10',
				payee: 'Streaming',
				amount: -2239,
				categoryId: null,
				every: 1,
				unit: 'month'
			})
		).toThrow(ScheduleProblem);
		saveSchedule(db, {
			accountId: ACCT.card,
			nextDate: '2026-03-10',
			payee: 'Streaming',
			amount: -2239,
			categoryId: CAT.fun,
			every: 1,
			unit: 'month'
		});
		enterDue(db, '2026-03-10');
		expect(scheduled()).toMatchObject([{ amount: -2239, partner_share: -1119, line: -1120 }]);
	});

	it('waits while it still needs checking (brought over from YNAB)', () => {
		saveSchedule(db, {
			accountId: ACCT.chequing,
			nextDate: '2026-03-10',
			payee: 'Gym',
			amount: -3149,
			categoryId: CAT.fun,
			every: 1,
			unit: 'month'
		});
		db.exec('UPDATE scheduled_transactions SET needs_check = 1');
		expect(enterDue(db, '2026-04-30')).toBe(0);
	});

	it('can be a transfer: both sides entered, linked, and matched to each download', () => {
		saveSchedule(db, {
			accountId: ACCT.savings,
			nextDate: '2026-03-10',
			payee: '',
			amount: -58420,
			categoryId: null,
			every: 2,
			unit: 'week',
			transferAccountId: ACCT.joint
		});
		// Shown on both accounts, each from its own side.
		expect(listSchedules(db, ACCT.savings)[0]).toMatchObject({
			payee: 'Transfer: Joint',
			amount: -58420,
			transferAccountId: ACCT.joint
		});
		expect(listSchedules(db, ACCT.joint)[0]).toMatchObject({
			payee: 'Transfer: Savings',
			amount: 58420,
			transferAccountId: ACCT.savings
		});
		enterDue(db, '2026-03-10');
		const sides = db
			.prepare(
				`SELECT id, account_id, amount, kind, transfer_peer_id, payee,
				        (SELECT COUNT(*) FROM transaction_lines l WHERE l.transaction_id = t.id) AS lines
				 FROM transactions t WHERE source = 'scheduled' ORDER BY amount`
			)
			.all() as { id: number; transfer_peer_id: number }[];
		expect(sides).toMatchObject([
			{
				account_id: ACCT.savings,
				amount: -58420,
				kind: 'transfer',
				payee: 'Transfer: Joint',
				lines: 0
			},
			{
				account_id: ACCT.joint,
				amount: 58420,
				kind: 'transfer',
				payee: 'Transfer: Savings',
				lines: 0
			}
		]);
		expect(sides[0].transfer_peer_id).toBe(sides[1].id);
		expect(sides[1].transfer_peer_id).toBe(sides[0].id);
		upload([ofx('555', [['2026-03-11', '-584.20', 'TRANSFER TO JOINT', 'x']])], {
			'555': ACCT.savings
		});
		expect(inbox()).toEqual([]);
	});

	it("takes money coming into a shared pot as the partner's, with no category", () => {
		saveSchedule(db, {
			accountId: ACCT.joint,
			nextDate: '2026-03-10',
			payee: 'Sam',
			amount: 100000,
			categoryId: null,
			every: 1,
			unit: 'month'
		});
		enterDue(db, '2026-03-10');
		expect(
			db
				.prepare(
					`SELECT amount, kind, person_id, partner_share,
					        (SELECT COUNT(*) FROM transaction_lines l WHERE l.transaction_id = t.id) AS lines
					 FROM transactions t WHERE source = 'scheduled'`
				)
				.get()
		).toEqual({
			amount: 100000,
			kind: 'partner_contribution',
			person_id: 'sam',
			partner_share: 0,
			lines: 0
		});
	});

	it('keeps a transfer to a tracking account on the budget side, with a category', () => {
		const base = {
			nextDate: '2026-03-10',
			payee: '',
			categoryId: null,
			every: 1,
			unit: 'month' as const
		};
		expect(() =>
			saveSchedule(db, {
				...base,
				accountId: ACCT.chequing,
				amount: -27900,
				transferAccountId: ACCT.loan
			})
		).toThrow(ScheduleProblem);
		// Made from the loan's page: kept on chequing all the same.
		saveSchedule(db, {
			...base,
			accountId: ACCT.loan,
			amount: 27900,
			categoryId: CAT.fun,
			transferAccountId: ACCT.chequing
		});
		expect(
			db.prepare('SELECT account_id, amount, category_id FROM scheduled_transactions').get()
		).toEqual({ account_id: ACCT.chequing, amount: -27900, category_id: CAT.fun });
		enterDue(db, '2026-03-10');
		expect(scheduled()).toMatchObject([
			{ amount: -27900, line: -27900 },
			{ amount: 27900, line: null }
		]);
	});
});

describe('entering by hand', () => {
	const row = (id: number) =>
		db
			.prepare(
				`SELECT t.payee, t.amount, t.partner_share, t.cleared, t.approved, t.bank_ref, t.kind,
				        (SELECT SUM(amount) FROM transaction_lines l WHERE l.transaction_id = t.id) AS line,
				        (SELECT category_id FROM transaction_lines l WHERE l.transaction_id = t.id) AS category
				 FROM transactions t WHERE id = ?`
			)
			.get(id) as Record<string, unknown>;

	it("adds a transaction that's approved and pending, matched by the bank's download", () => {
		expect(() =>
			addTransaction(db, {
				accountId: ACCT.chequing,
				date: '2026-03-10',
				payee: 'Bakery',
				amount: -850,
				categoryId: null
			})
		).toThrow(EntryProblem);
		const id = addTransaction(db, {
			accountId: ACCT.chequing,
			date: '2026-03-10',
			payee: 'Bakery',
			amount: -850,
			categoryId: CAT.groceries
		});
		expect(row(id)).toMatchObject({ cleared: 'uncleared', approved: 1, line: -850 });
		upload([ofx('111', [['2026-03-11', '-8.50', 'BAKERY 123', 'k']])], { '111': ACCT.chequing });
		expect(row(id)).toMatchObject({ payee: 'Bakery', bank_ref: 'fitid:k', cleared: 'cleared' });
		expect(inbox()).toEqual([]);
	});

	it('takes the usual share on a shared card', () => {
		const id = addTransaction(db, {
			accountId: ACCT.card,
			date: '2026-03-10',
			payee: 'Dinner',
			amount: -3001,
			categoryId: CAT.fun
		});
		expect(row(id)).toMatchObject({ partner_share: -1500, line: -1501 });
	});

	it('reconciles: adjusts to Ready to Assign and locks what has cleared, not pending', () => {
		db.exec(
			`INSERT INTO categories (id, group_id, name, kind, sort) VALUES (9, 1, 'Ready to Assign', 'ready_to_assign', 0)`
		);
		const pending = addTransaction(db, {
			accountId: ACCT.chequing,
			date: '2026-03-10',
			payee: 'Bakery',
			amount: -850,
			categoryId: CAT.groceries
		});
		// History in setup: four cleared rows, -163.33 in all.
		expect(clearedBalance(db, ACCT.chequing)).toBe(-16333);
		expect(reconcile(db, ACCT.chequing, -16333, '2026-03-12')).toBe(0);
		expect(
			db.prepare(`SELECT COUNT(*) FROM transactions WHERE cleared = 'reconciled'`).pluck().get()
		).toBe(4);
		expect(row(pending).cleared).toBe('uncleared');

		// The bank has $1.20 more than Tanuki.
		expect(reconcile(db, ACCT.chequing, -16213, '2026-03-12')).toBe(120);
		const adj = db
			.prepare(`SELECT id FROM transactions WHERE payee = 'Reconciliation balance adjustment'`)
			.pluck()
			.get() as number;
		expect(row(adj)).toMatchObject({
			amount: 120,
			kind: 'adjustment',
			category: 9,
			cleared: 'reconciled'
		});
		expect(clearedBalance(db, ACCT.chequing)).toBe(-16213);
		// A downloaded row of the same amount isn't matched to the adjustment.
		upload([ofx('111', [['2026-03-12', '1.20', 'INTEREST', 'i']])], { '111': ACCT.chequing });
		expect(row(adj).bank_ref).toBeNull();
		expect(() => reconcile(db, ACCT.loan, 0, '2026-03-12')).toThrow(EntryProblem);
	});
});

describe('payee rules', () => {
	it('always win over what was learned, by name or by bank text', () => {
		// Learned: Costco is groceries.
		expect(new PayeeSuggester(db).suggest('COSTCO WHOLESALE W100', -100)).toMatchObject({
			payee: 'Costco',
			categoryId: CAT.groceries
		});
		saveRule(db, { payee: 'Costco', categoryId: CAT.fun });
		expect(new PayeeSuggester(db).suggest('COSTCO WHOLESALE W100', -100)).toEqual({
			payee: 'Costco',
			categoryId: CAT.fun,
			confident: true
		});
		// Bank text you've never seen, renamed and categorised by a rule.
		saveRule(db, { payee: 'Amazon', match: 'amzn mktp', categoryId: CAT.fun });
		expect(new PayeeSuggester(db).suggest('AMZN Mktp CA*5988J12D2 TORONTO', -100)).toEqual({
			payee: 'Amazon',
			categoryId: CAT.fun,
			confident: true
		});
		// Typing the payee in by hand picks the rule's category too.
		expect(knownPayees(db).find((p) => p.payee === 'Costco')?.categoryId).toBe(CAT.fun);
	});

	it('fill in downloads, ready to approve', () => {
		saveRule(db, { payee: 'Amazon', match: 'AMZN', categoryId: CAT.fun });
		upload([ofx('111', [['2026-03-02', '-25.00', 'AMZN Mktp CA*XYZ123', 'a']])], {
			'111': ACCT.chequing
		});
		expect(inbox()).toMatchObject([{ payee: 'Amazon', category: CAT.fun, review: null }]);
	});

	it('can fill in what is already waiting in the Inbox, not what was approved', () => {
		upload(
			[
				ofx('111', [
					['2026-03-02', '-25.00', 'NEW BOOKSHOP 22', 'a'],
					['2026-03-03', '-40.00', 'NEW BOOKSHOP 22', 'b']
				])
			],
			{ '111': ACCT.chequing }
		);
		expect(inbox().map((t) => t.review)).toEqual(['new_payee', 'new_payee']);
		const id = saveRule(db, { payee: 'Bookshop', match: 'new bookshop', categoryId: CAT.fun });
		expect(applyToInbox(db, id)).toBe(2);
		expect(inbox()).toMatchObject([
			{ payee: 'Bookshop', category: CAT.fun, review: null, line_total: -2500 },
			{ payee: 'Bookshop', category: CAT.fun, review: null }
		]);
		// Approved history keeps its category.
		saveRule(db, { payee: 'Cinema', categoryId: CAT.groceries });
		expect(
			db
				.prepare(
					`SELECT l.category_id FROM transactions t JOIN transaction_lines l ON l.transaction_id = t.id WHERE t.payee = 'Cinema'`
				)
				.pluck()
				.get()
		).toBe(CAT.fun);
	});

	it('can add tags: downloads arrive tagged, waiting ones get them, past ones keep them', () => {
		const id = saveRule(db, {
			payee: 'Amazon',
			match: 'AMZN',
			categoryId: null,
			tags: ['Shop', 'Reno']
		});
		expect(
			listRules(db)
				.find((r) => r.id === id)!
				.tags.map((t) => t.name)
		).toEqual(['Reno', 'Shop']);
		upload([ofx('111', [['2026-03-02', '-25.00', 'AMZN Mktp CA*XYZ123', 'a']])], {
			'111': ACCT.chequing
		});
		const tagNames = (payee: string) =>
			db
				.prepare(
					`SELECT g.name FROM transaction_tags tt JOIN tags g ON g.id = tt.tag_id
					 JOIN transactions t ON t.id = tt.transaction_id WHERE t.payee = ? ORDER BY g.name`
				)
				.pluck()
				.all(payee);
		expect(tagNames('Amazon')).toEqual(['Reno', 'Shop']);

		// A rule made later tags what's waiting when it fills them in.
		upload([ofx('111', [['2026-03-04', '-40.00', 'NEW BOOKSHOP 22', 'b']])], {
			'111': ACCT.chequing
		});
		const book = saveRule(db, {
			payee: 'Bookshop',
			match: 'new bookshop',
			categoryId: CAT.fun,
			tags: ['Reno']
		});
		applyToInbox(db, book);
		expect(tagNames('Bookshop')).toEqual(['Reno']);

		// Changing the rule's tags replaces them; deleting it leaves past tags alone.
		saveRule(db, { id, payee: 'Amazon', match: 'AMZN', categoryId: null, tags: ['Shop'] });
		expect(
			listRules(db)
				.find((r) => r.id === id)!
				.tags.map((t) => t.name)
		).toEqual(['Shop']);
		deleteRule(db, id);
		expect(tagNames('Amazon')).toEqual(['Reno', 'Shop']);
	});

	it('a rule needs a category, bank text or a tag', () => {
		expect(() => saveRule(db, { payee: 'X', categoryId: null })).toThrow(RuleProblem);
		expect(saveRule(db, { payee: 'X', categoryId: null, tags: ['Trip'] })).toBeGreaterThan(0);
	});

	it('takes your share on a shared card', () => {
		saveRule(db, { payee: 'Bookshop', match: 'bookshop', categoryId: CAT.fun });
		upload([ofx('222', [['2026-03-02', '-40.00', 'BOOKSHOP', 'c']], undefined, true)], {
			'222': ACCT.card
		});
		expect(inbox()).toMatchObject([{ payee: 'Bookshop', category: CAT.fun, line_total: -2000 }]);
	});

	it('one per payee; the longest bank text wins; checked when saved', () => {
		const a = saveRule(db, { payee: 'Amazon', match: 'amzn', categoryId: CAT.fun });
		saveRule(db, { payee: 'Prime Video', match: 'amzn prime video', categoryId: CAT.fun });
		expect(ruleFor(db, 'AMZN PRIME VIDEO*123', null)?.payee).toBe('Prime Video');
		expect(ruleFor(db, 'AMZN MKTP', null)?.payee).toBe('Amazon');
		// Saving Amazon again changes its rule.
		expect(saveRule(db, { payee: 'amazon', match: 'amzn', categoryId: CAT.groceries })).toBe(a);
		expect(() => saveRule(db, { payee: '', categoryId: CAT.fun })).toThrow(RuleProblem);
		expect(() => saveRule(db, { payee: 'X', categoryId: null })).toThrow(RuleProblem);
		expect(() => saveRule(db, { payee: 'X', match: 'ab', categoryId: CAT.fun })).toThrow(
			RuleProblem
		);
		deleteRule(db, a);
		expect(listRules(db).map((r) => r.payee)).toEqual(['Prime Video']);
	});
});
