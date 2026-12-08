/** SimpleFIN sync, with a made-up household (me, partner Sam) and a pretend SimpleFIN. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from '../db/index.ts';
import { useKeyForTests, decrypt } from '../secrets.ts';
import { assignAccount, receiveFiles } from '../inbox/importer.ts';
import { claimUrl, toBankFile, type SfAccount } from './client.ts';
import {
	applyFetch,
	connect,
	connectionState,
	fetchNow,
	fetchStart,
	linkAccount,
	dailyFetch,
	quietBanks,
	saveAccess,
	SimplefinProblem
} from './sync.ts';
import { setUpLoan } from '../loan.ts';
import { beginStep, endStep, undoState } from '../undo.ts';
import { bankChecks, recordBankBalance } from '../bankbalance.ts';
import { listAccounts } from '../queries.ts';

useKeyForTests('test key');

let db: DB;
const ACCT = { chequing: 1, card: 2, invest: 3, loan: 4 };
const ACCESS = 'https://user:secret-pass@bridge.example.org/simplefin';
const NOW = new Date('2026-03-20T18:00:00Z');
const ts = (date: string) => Date.parse(`${date}T12:00:00Z`) / 1000;

function setup() {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Card', 'credit', 1, 'split', 'sam', 50),
		  (3, 'Investments', 'investment', 0, NULL, NULL, NULL),
		  (4, 'Loan', 'loan', 0, NULL, NULL, NULL);
		INSERT INTO category_groups (id, name, hidden, sort) VALUES (1, 'Everyday', 0, 1);
		INSERT INTO categories (id, group_id, name, sort) VALUES (1, 1, 'Fitness', 1), (2, 1, 'Fun', 2);
	`);
	// History from a download: the gym, worded the download's way, always Fitness.
	for (const date of ['2026-01-05', '2026-02-05']) {
		const id = db
			.prepare(
				`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source,
				   bank_payee, bank_ref)
				 VALUES (1, ?, 'Gym', -3000, 'cleared', 'regular', 'file', 'GYM CO SPRINGFIELD ON', ?)`
			)
			.run(date, `ofx:${date}`).lastInsertRowid;
		db.prepare(
			'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, 1, -3000)'
		).run(id);
	}
}

function account(
	id: string,
	name: string,
	balance: string,
	rows: Partial<SfAccount['transactions'][number]>[]
): SfAccount {
	return {
		id,
		org: { name: 'Test Bank' },
		name,
		currency: 'CAD',
		balance,
		'balance-date': ts('2026-03-20'),
		transactions: rows.map((r, i) => ({
			id: `TRN-${id}-${i}`,
			posted: ts('2026-03-18'),
			amount: '-1.00',
			description: 'SOMETHING',
			...r
		}))
	};
}

/** A pretend SimpleFIN: answers /accounts with `accounts`, records what was asked. */
function bank(accounts: () => SfAccount[], status = 200) {
	const asked: string[] = [];
	const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
		asked.push(String(input));
		if (status !== 200) return new Response('no', { status });
		if (init?.method === 'POST') return new Response(ACCESS);
		return Response.json({ errors: [], accounts: accounts() });
	}) as typeof fetch;
	return { fn, asked };
}

const rows = (accountId: number) =>
	db
		.prepare(
			`SELECT t.date, t.payee, t.amount, t.source, t.bank_ref, t.approved, t.review,
			        (SELECT category_id FROM transaction_lines l WHERE l.transaction_id = t.id) AS category
			 FROM transactions t WHERE account_id = ? ORDER BY date, id`
		)
		.all(accountId) as {
		date: string;
		payee: string;
		amount: number;
		source: string;
		bank_ref: string | null;
		approved: number;
		review: string | null;
		category: number | null;
	}[];

beforeEach(setup);

describe('connecting', () => {
	it('claims a setup token and keeps the access link encrypted', async () => {
		const token = Buffer.from('https://bridge.example.org/claim/abc').toString('base64');
		const { fn, asked } = bank(() => []);
		await connect(db, token, fn);
		expect(asked).toEqual(['https://bridge.example.org/claim/abc']);
		const stored = db
			.prepare(`SELECT value FROM settings WHERE key = 'simplefin_access'`)
			.pluck()
			.get() as string;
		expect(stored).not.toContain('secret-pass');
		expect(decrypt(stored)).toBe(ACCESS);
		expect(connectionState(db).connected).toBe(true);
	});

	it("won't call anything but a public https address", () => {
		for (const url of [
			'http://bridge.example.org/claim',
			'https://localhost/claim',
			'https://192.168.1.10/claim',
			'https://router/claim'
		])
			expect(() => claimUrl(Buffer.from(url).toString('base64'))).toThrow(SimplefinProblem);
		expect(() => claimUrl('not a token')).toThrow(SimplefinProblem);
	});

	it('says plainly when SimpleFIN refuses the connection, and remembers it', async () => {
		saveAccess(db, ACCESS);
		await expect(fetchNow(db, { now: NOW, fetchFn: bank(() => [], 403).fn })).rejects.toThrow(
			/no longer accepts/
		);
		expect(connectionState(db).problem).toMatch(/no longer accepts/);
	});
});

describe('fetching', () => {
	beforeEach(() => saveAccess(db, ACCESS));

	it('lists new SimpleFIN accounts to link, and brings in nothing until linked', () => {
		const s = applyFetch(
			db,
			{ messages: [], accounts: [account('A1', 'Chequing 123', '500.00', [{}])] },
			NOW
		);
		expect(s.toLink).toBe(1);
		expect(rows(ACCT.chequing)).toHaveLength(2);
		linkAccount(db, 'A1', ACCT.chequing);
		expect(connectionState(db).accounts[0]).toMatchObject({ accountId: 1, brings: 'transactions' });
	});

	it('brings a linked account its new rows once, through the importer', () => {
		const feed = [
			account('A1', 'Chequing 123', '0', [
				{
					id: 'T1',
					posted: ts('2026-03-10'),
					amount: '-30.00',
					description: 'PREAUTHORIZED DEBIT GYM CO SPRINGFIELD ON'
				},
				{ id: 'T2', posted: ts('2026-03-12'), amount: '-12.50', description: 'CINEMA PLACE' }
			])
		];
		applyFetch(db, { messages: [], accounts: feed }, NOW);
		linkAccount(db, 'A1', ACCT.chequing);
		const first = applyFetch(db, { messages: [], accounts: feed }, NOW);
		expect(first.added).toBe(2);
		const again = applyFetch(db, { messages: [], accounts: feed }, NOW);
		expect(again.added).toBe(0);
		const fresh = rows(ACCT.chequing).filter((r) => r.source === 'simplefin');
		expect(fresh).toHaveLength(2);
		// The gym, worded differently, is still the gym and still Fitness.
		expect(fresh[0]).toMatchObject({ payee: 'Gym', category: 1, approved: 0, bank_ref: 'sfin:T1' });
		expect(fresh[1]).toMatchObject({ payee: 'Cinema Place', review: 'new_payee' });
	});

	it("links a row already downloaded instead of adding it again, and keeps SimpleFIN's ID", () => {
		receiveFiles(db, [], {});
		const ofx = `OFXHEADER:100\n<OFX><STMTRS><ACCTID>999<BANKTRANLIST>\n<STMTTRN><TRNTYPE>X<DTPOSTED>20260315<TRNAMT>-45.00<FITID>F1<NAME>HARDWARE</STMTTRN>\n</BANKTRANLIST></STMTRS></OFX>`;
		const batch = receiveFiles(db, [{ name: 'c.qfx', bytes: new TextEncoder().encode(ofx) }]);
		const wait = db
			.prepare(`SELECT id FROM import_files WHERE batch = ?`)
			.pluck()
			.get(batch) as number;
		assignAccount(db, wait, ACCT.chequing);
		expect(rows(ACCT.chequing).filter((r) => r.amount === -4500)).toHaveLength(1);

		const feed = [
			account('A1', 'Chequing', '0', [
				{ id: 'S1', posted: ts('2026-03-16'), amount: '-45.00', description: 'HARDWARE STORE' }
			])
		];
		applyFetch(db, { messages: [], accounts: feed }, NOW);
		linkAccount(db, 'A1', ACCT.chequing);
		expect(applyFetch(db, { messages: [], accounts: feed }, NOW).added).toBe(0);
		const hw = rows(ACCT.chequing).filter((r) => r.amount === -4500);
		expect(hw).toHaveLength(1);
		expect(hw[0].bank_ref).toBe('sfin:S1');

		// The same file downloaded again later: still one.
		const again = receiveFiles(db, [{ name: 'c.qfx', bytes: new TextEncoder().encode(ofx) }]);
		expect(db.prepare(`SELECT added FROM import_files WHERE batch = ?`).pluck().get(again)).toBe(0);
		expect(rows(ACCT.chequing).filter((r) => r.amount === -4500)).toHaveLength(1);
	});

	it('leaves alone rows from before the account was linked', () => {
		const feed = [
			account('A1', 'Chequing', '0', [
				{ id: 'OLD', posted: ts('2026-01-10'), amount: '-99.00', description: 'BEFORE' },
				{ id: 'NEW', posted: ts('2026-03-01'), amount: '-5.00', description: 'AFTER' }
			])
		];
		applyFetch(db, { messages: [], accounts: feed }, NOW);
		linkAccount(db, 'A1', ACCT.chequing);
		applyFetch(db, { messages: [], accounts: feed }, NOW);
		// Latest row was Feb 5, so SimpleFIN rows count from 14 days before that.
		expect(rows(ACCT.chequing).map((r) => r.amount)).not.toContain(-9900);
		expect(rows(ACCT.chequing).map((r) => r.amount)).toContain(-500);
	});

	it("fills in the partner's share on a split card, as a download does", () => {
		const feed = [
			account('C1', 'Card', '-20.00', [{ id: 'P', amount: '-20.00', description: 'DINER' }])
		];
		applyFetch(db, { messages: [], accounts: feed }, NOW);
		linkAccount(db, 'C1', ACCT.card);
		applyFetch(db, { messages: [], accounts: feed }, NOW);
		const r = db
			.prepare(`SELECT partner_share FROM transactions WHERE bank_ref = 'sfin:P'`)
			.pluck()
			.get();
		expect(r).toBe(-1000);
	});

	it('replaces a pending row with the posted one under its new ID, keeping what you approved', () => {
		const pending = [
			account('A1', 'Chequing', '0', [
				{
					id: 'PEND',
					posted: 0,
					transacted_at: ts('2026-03-18'),
					pending: true,
					amount: '-8.00',
					description: 'CAFE'
				}
			])
		];
		applyFetch(db, { messages: [], accounts: pending }, NOW);
		linkAccount(db, 'A1', ACCT.chequing);
		applyFetch(db, { messages: [], accounts: pending }, NOW);
		db.prepare(
			`UPDATE transactions SET approved = 1, payee = 'Corner Cafe' WHERE bank_ref = 'sfin:PEND'`
		).run();
		const posted = [
			account('A1', 'Chequing', '0', [
				{ id: 'POST', posted: ts('2026-03-19'), amount: '-8.00', description: 'CAFE' }
			])
		];
		applyFetch(db, { messages: [], accounts: posted }, NOW);
		const cafe = rows(ACCT.chequing).filter((r) => r.amount === -800);
		expect(cafe).toHaveLength(1);
		expect(cafe[0]).toMatchObject({ payee: 'Corner Cafe', approved: 1, bank_ref: 'sfin:POST' });
	});

	it("takes an investment's balance for Net worth", () => {
		const feed = [account('I1', 'Brokerage', '1234.56', [])];
		applyFetch(db, { messages: [], accounts: feed }, NOW);
		linkAccount(db, 'I1', ACCT.invest);
		expect(connectionState(db).accounts[0].brings).toBe('balance');
		applyFetch(db, { messages: [], accounts: feed }, NOW);
		applyFetch(db, { messages: [], accounts: feed }, NOW);
		const sum = db
			.prepare('SELECT SUM(amount) FROM transactions WHERE account_id = 3')
			.pluck()
			.get();
		expect(sum).toBe(123456);
		expect(db.prepare('SELECT COUNT(*) FROM transactions WHERE account_id = 3').pluck().get()).toBe(
			1
		);
	});

	it("keeps SimpleFIN's own messages to show", () => {
		applyFetch(db, { messages: ['Test Bank needs you to sign in again.'], accounts: [] }, NOW);
		expect(connectionState(db).messages).toEqual(['Test Bank needs you to sign in again.']);
	});

	it('asks for 14 days, or back to before the newest row of an account just linked', async () => {
		expect(fetchStart(db, NOW).toISOString().slice(0, 10)).toBe('2026-03-06');
		applyFetch(db, { messages: [], accounts: [account('A1', 'Chequing', '0', [])] }, NOW);
		linkAccount(db, 'A1', ACCT.chequing);
		expect(fetchStart(db, NOW).toISOString().slice(0, 10)).toBe('2026-01-22');
		const { fn, asked } = bank(() => []);
		await fetchNow(db, { now: NOW, fetchFn: fn });
		expect(asked[0]).toContain(`start-date=${Date.parse('2026-01-22T00:00:00Z') / 1000}`);
		expect(asked[0]).not.toContain('secret-pass');
	});

	it('moves the link when another SimpleFIN account takes over a Tanuki account', () => {
		applyFetch(
			db,
			{ messages: [], accounts: [account('A1', 'One', '0', []), account('A2', 'Two', '0', [])] },
			NOW
		);
		expect(linkAccount(db, 'A1', ACCT.chequing).movedFrom).toBeNull();
		expect(linkAccount(db, 'A2', ACCT.chequing).movedFrom).toBe('One');
		const [one, two] = connectionState(db).accounts;
		expect(one).toMatchObject({ id: 'A1', accountId: null, leftOut: true });
		expect(two).toMatchObject({ id: 'A2', accountId: ACCT.chequing });
	});
});

describe('a bank connected again', () => {
	beforeEach(() => saveAccess(db, ACCESS));

	const posted = (id: string, date: string, amount: string, description: string) => ({
		id,
		posted: ts(date),
		amount,
		description
	});

	it('adds nothing twice when the bank comes back as a new SimpleFIN account', () => {
		const before = [
			posted('OLD-1', '2026-03-02', '-20.00', 'COFFEE'),
			posted('OLD-2', '2026-03-02', '-20.00', 'COFFEE'),
			posted('OLD-3', '2026-03-05', '-45.00', 'HARDWARE')
		];
		applyFetch(db, { messages: [], accounts: [account('A1', 'Chequing', '0', before)] }, NOW);
		linkAccount(db, 'A1', ACCT.chequing);
		applyFetch(db, { messages: [], accounts: [account('A1', 'Chequing', '0', before)] }, NOW);
		expect(rows(ACCT.chequing).filter((r) => r.source === 'simplefin')).toHaveLength(3);

		// Reconnected on SimpleFIN Bridge: same rows, new account and new IDs, one new row.
		const later = new Date('2026-03-24T18:00:00Z');
		const again = [
			posted('NEW-1', '2026-03-02', '-20.00', 'COFFEE'),
			posted('NEW-2', '2026-03-02', '-20.00', 'COFFEE'),
			posted('NEW-3', '2026-03-05', '-45.00', 'HARDWARE'),
			posted('NEW-4', '2026-03-22', '-8.00', 'BAKERY')
		];
		applyFetch(db, { messages: [], accounts: [account('B1', 'Chequing', '0', again)] }, later);
		linkAccount(db, 'B1', ACCT.chequing);
		const s = applyFetch(
			db,
			{ messages: [], accounts: [account('B1', 'Chequing', '0', again)] },
			later
		);
		expect(s.added).toBe(1);
		const synced = rows(ACCT.chequing).filter((r) => r.source === 'simplefin');
		expect(synced.map((r) => r.bank_ref)).toEqual([
			'sfin:NEW-1',
			'sfin:NEW-2',
			'sfin:NEW-3',
			'sfin:NEW-4'
		]);
	});

	it('still adds a second identical charge on an ordinary fetch', () => {
		const one = [posted('T1', '2026-03-02', '-20.00', 'COFFEE')];
		applyFetch(db, { messages: [], accounts: [account('A1', 'Chequing', '0', one)] }, NOW);
		linkAccount(db, 'A1', ACCT.chequing);
		applyFetch(db, { messages: [], accounts: [account('A1', 'Chequing', '0', one)] }, NOW);
		const two = [...one, posted('T2', '2026-03-03', '-20.00', 'COFFEE')];
		expect(
			applyFetch(db, { messages: [], accounts: [account('A1', 'Chequing', '0', two)] }, NOW).added
		).toBe(1);
	});

	it('says which bank has gone quiet, and marks its accounts', () => {
		const feed = (date: string) => [
			{ ...account('A1', 'Chequing', '0', []), 'balance-date': ts(date) },
			{ ...account('A2', 'Card', '0', []), 'balance-date': ts('2026-03-20') }
		];
		applyFetch(db, { messages: [], accounts: feed('2026-03-20') }, NOW);
		linkAccount(db, 'A1', ACCT.chequing);
		linkAccount(db, 'A2', ACCT.card);
		expect(quietBanks(db, '2026-03-20')).toEqual([]);
		// Friday's news on Monday is a weekend, not a problem.
		expect(quietBanks(db, '2026-03-23')).toEqual([]);

		applyFetch(db, { messages: [], accounts: feed('2026-03-16') }, NOW);
		expect(quietBanks(db, '2026-03-20')).toEqual([
			{
				org: 'Test Bank',
				since: '2026-03-16',
				accounts: [{ id: ACCT.chequing, name: 'Chequing', since: '2026-03-16' }]
			}
		]);
		const side = listAccounts(db, '2026-03-20');
		expect(side.find((a) => a.id === ACCT.chequing)?.quietSince).toBe('2026-03-16');
		expect(side.find((a) => a.id === ACCT.card)?.quietSince).toBeNull();
		expect(connectionState(db).quiet).toHaveLength(1);
	});

	it('looks back to before a quiet bank went quiet, to catch up', () => {
		const quiet = [{ ...account('A1', 'Chequing', '0', []), 'balance-date': ts('2026-02-20') }];
		applyFetch(db, { messages: [], accounts: quiet }, NOW);
		linkAccount(db, 'A1', ACCT.chequing);
		applyFetch(db, { messages: [], accounts: quiet }, NOW);
		expect(fetchStart(db, NOW).toISOString().slice(0, 10)).toBe('2026-02-06');
	});
});

describe('a loan', () => {
	beforeEach(() => {
		setUpLoan(
			db,
			ACCT.loan,
			{
				rateBp: 500,
				compounding: 'semi_annual',
				payment: 30000,
				frequency: 'biweekly',
				nextDue: '2026-03-20',
				maturityDate: null
			},
			{ date: '2026-01-01', owed: 5_000_000 },
			'2026-03-20'
		);
		applyFetch(db, { messages: [], accounts: [] }, NOW);
	});
	const lenderRows = () =>
		db
			.prepare(
				`SELECT date FROM transactions WHERE account_id = 4 AND source_ref LIKE 'loan:balance:%'`
			)
			.pluck()
			.all();
	const loanAt = (date: string) => ({
		...account('L1', 'Mortgage', '-4900000.00', []),
		balance: '-49000.00',
		'balance-date': ts(date)
	});

	it("takes the lender's balance when it differs", () => {
		applyFetch(db, { messages: [], accounts: [loanAt('2026-03-16')] }, NOW);
		linkAccount(db, 'L1', ACCT.loan);
		applyFetch(db, { messages: [], accounts: [loanAt('2026-03-16')] }, NOW);
		expect(lenderRows()).toContain('2026-03-16');
		const owed = db
			.prepare(`SELECT SUM(amount) FROM transactions WHERE account_id = 4 AND date <= '2026-03-16'`)
			.pluck()
			.get();
		expect(owed).toBe(-4_900_000);
	});

	it("waits while a payment may not have reached the lender's balance yet", () => {
		applyFetch(db, { messages: [], accounts: [loanAt('2026-03-08')] }, NOW);
		linkAccount(db, 'L1', ACCT.loan);
		applyFetch(db, { messages: [], accounts: [loanAt('2026-03-08')] }, NOW);
		expect(lenderRows()).not.toContain('2026-03-08');
	});
});

describe('the daily fetch', () => {
	beforeEach(() => saveAccess(db, ACCESS));
	const feed = () => [account('A1', 'Chequing', '0', [{ amount: '-5.00' }])];

	it('runs once a day, as one step you can undo', async () => {
		const { fn, asked } = bank(feed);
		applyFetch(db, { messages: [], accounts: feed() }, NOW);
		linkAccount(db, 'A1', ACCT.chequing);
		expect(await dailyFetch(db, new Date('2026-03-20T20:00:00Z'), fn)).toBeNull(); // too soon
		expect(asked).toHaveLength(0);
		const later = new Date('2026-03-21T15:00:00Z');
		expect(await dailyFetch(db, later, fn)).toMatchObject({ added: 1 });
		expect(undoState(db).undo).toMatch(/^Fetched from SimpleFIN/);
	});

	it("doesn't save in the middle of someone else's change", async () => {
		const { fn } = bank(feed);
		const step = beginStep(db, 'Something else');
		expect(await dailyFetch(db, NOW, fn)).toBeNull();
		endStep(db, step);
		expect(connectionState(db).fetchedAt).toBeNull();
	});

	it('keeps a problem to show, and waits a day before trying again', async () => {
		const { fn, asked } = bank(feed, 403);
		await dailyFetch(db, NOW, fn);
		expect(connectionState(db).problem).toMatch(/no longer accepts/);
		await dailyFetch(db, new Date('2026-03-20T19:00:00Z'), fn);
		expect(asked).toHaveLength(1);
	});
});

describe('whether Tanuki matches the bank', () => {
	it('keeps the balance from each fetch, and notices a change made since', () => {
		applyFetch(db, { messages: [], accounts: [account('A1', 'Chequing', '-60.00', [])] }, NOW);
		linkAccount(db, 'A1', ACCT.chequing);
		applyFetch(db, { messages: [], accounts: [account('A1', 'Chequing', '-60.00', [])] }, NOW);
		expect(bankChecks(db).get(ACCT.chequing)).toEqual({
			bank: -6000,
			tanuki: -6000,
			asOf: '2026-03-20',
			ok: true
		});
		db.prepare(`DELETE FROM transactions WHERE bank_ref = 'ofx:2026-01-05'`).run();
		expect(bankChecks(db).get(ACCT.chequing)).toMatchObject({ tanuki: -3000, ok: false });
	});

	it('keeps the latest day, whichever arrives last', () => {
		recordBankBalance(db, ACCT.card, '2026-03-10', -500);
		recordBankBalance(db, ACCT.card, '2026-03-01', -900);
		expect(bankChecks(db).get(ACCT.card)?.asOf).toBe('2026-03-10');
	});

	it("allows for a file that doesn't say which way round its balance is", () => {
		recordBankBalance(db, ACCT.chequing, '2026-03-01', 6000, true);
		expect(bankChecks(db).get(ACCT.chequing)).toMatchObject({ bank: -6000, ok: true });
	});

	it("takes a balance account's figure as matching", () => {
		const feed = [account('I1', 'Brokerage', '1234.56', [])];
		applyFetch(db, { messages: [], accounts: feed }, NOW);
		linkAccount(db, 'I1', ACCT.invest);
		applyFetch(db, { messages: [], accounts: feed }, NOW);
		expect(bankChecks(db).get(ACCT.invest)).toMatchObject({ bank: 123456, ok: true });
	});
});

describe('toBankFile', () => {
	it('turns an account into rows the importer takes, dated where the household is', () => {
		const f = toBankFile(
			account('A1', 'X', '-5.25', [{ id: 'T', amount: '-5.25', description: '  SHOP  ' }]),
			null,
			'America/Toronto'
		);
		expect(f).toMatchObject({
			format: 'simplefin',
			accountRef: 'sfin:A1',
			rows: [{ date: '2026-03-18', amount: -525, payee: 'SHOP', ref: 'sfin:T', pending: false }],
			balance: { amount: -525, asOf: '2026-03-20', signUncertain: false }
		});
	});
});
