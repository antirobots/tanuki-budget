/** Split accounts settled per statement (D2, D3), with a made-up household: me and Sam. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from './db/index.ts';
import {
	addStatement,
	nextClose,
	openPeriod,
	partnerLines,
	recordSettleUp,
	removeStatement,
	setPartnerStart,
	setStatementDay,
	SplitProblem,
	splitSummary,
	statements,
	suggestedStart
} from './split.ts';

let db: DB;
const CARD = 2;
let id = 0;
function txn(
	date: string,
	amount: number,
	kind = 'regular',
	/** The partner's part of it. */
	share = 0
) {
	db.prepare(
		`INSERT INTO transactions (id, account_id, date, amount, cleared, kind, person_id, partner_share, source)
		 VALUES (?, ?, ?, ?, 'cleared', ?, ?, ?, 'manual')`
	).run(++id, CARD, date, amount, kind, kind === 'partner_payment' ? 'sam' : null, share);
}

beforeEach(() => {
	db = openDb(':memory:');
	id = 0;
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Shared card', 'credit', 1, 'split', 'sam', 50);
	`);
	// September 16 – October 15: $100 and $40 of charges. October 16 – November 15: $60.
	txn('2026-09-20', -10000, 'regular', -5000);
	txn('2026-10-02', -4000, 'regular', -2000);
	txn('2026-10-20', 3500, 'partner_payment'); // Sam's half of the Oct 15 statement... nearly
	txn('2026-10-22', -6000, 'regular', -3000);
	txn('2026-10-25', -1000, 'regular', 0); // all mine (share chip)
});

describe('statements', () => {
	it('suggests the next statement from the usual day, or the last day of a short month', () => {
		expect(nextClose('2026-10-15', 15)).toBe('2026-10-15');
		expect(nextClose('2026-10-16', 15)).toBe('2026-11-15');
		expect(nextClose('2027-02-10', 31)).toBe('2027-02-28');
		expect(() => setStatementDay(db, CARD, 0)).toThrow(SplitProblem);
		expect(() => setStatementDay(db, 1, 15)).toThrow(SplitProblem); // not a split account
	});

	it("records statements as the bank issued them; the partner's half is half the New Balance", () => {
		expect(statements(db, CARD, '2026-11-01')).toEqual([]);
		addStatement(db, CARD, '2026-09-15', 2000);
		addStatement(db, CARD, '2026-10-15', 13999); // an odd cent: the half rounds up
		const [latest, before] = statements(db, CARD, '2026-11-01');
		expect(latest).toEqual({
			from: '2026-09-16',
			to: '2026-10-15',
			newBalance: 13999,
			partnerHalf: 7000,
			yourHalf: 6999,
			partnerPaid: [{ date: '2026-10-20', amount: 3500 }]
		});
		expect(before).toMatchObject({ from: null, to: '2026-09-15', partnerPaid: [] });
		// Correcting a statement replaces it; removing takes it away.
		addStatement(db, CARD, '2026-10-15', 14000);
		expect(statements(db, CARD, '2026-11-01')[0].partnerHalf).toBe(7000);
		removeStatement(db, CARD, '2026-09-15');
		expect(statements(db, CARD, '2026-11-01')).toHaveLength(1);
	});

	it('shows what has built up since the last statement', () => {
		setStatementDay(db, CARD, 15);
		addStatement(db, CARD, '2026-10-15', 14000);
		expect(openPeriod(db, CARD)).toEqual({
			from: '2026-10-16',
			expected: '2026-11-15',
			charges: -7000,
			partnerShare: -3000
		});
	});
});

describe("the partner's balance", () => {
	beforeEach(() => addStatement(db, CARD, '2026-10-15', 14000));

	it('starts from their half of the latest statement, then follows the card', () => {
		const start = suggestedStart(db, CARD, '2026-11-01')!;
		expect(start).toEqual({ date: '2026-10-15', amount: 7000 });
		expect(splitSummary(db, CARD, '2026-11-01').owed).toBeNull();
		setPartnerStart(db, CARD, start.date, start.amount);
		// Owed 70 at the close, paid 35 on Oct 20, then 30 more of charges since.
		expect(splitSummary(db, CARD, '2026-11-01')).toMatchObject({
			partnerName: 'Sam',
			owed: 7000 - 3500 + 3000,
			lastPayment: { date: '2026-10-20', amount: 3500 }
		});
	});

	it('records a debt settled another way', () => {
		setPartnerStart(db, CARD, '2026-10-15', 7000);
		recordSettleUp(db, CARD, '2026-10-28', 3500, 'e-Transfer');
		const s = splitSummary(db, CARD, '2026-11-01');
		expect(s.owed).toBe(3000);
		expect(s.settleUps).toEqual([{ date: '2026-10-28', amount: 3500, note: 'e-Transfer' }]);
		expect(partnerLines(db, '2026-11-01')).toEqual([
			{ accountId: CARD, partnerName: 'Sam', owed: 3000 }
		]);
	});

	it('setting the start again replaces it', () => {
		setPartnerStart(db, CARD, '2026-10-15', 7000);
		setPartnerStart(db, CARD, '2026-10-15', 6000);
		expect(splitSummary(db, CARD, '2026-11-01').owed).toBe(6000 - 3500 + 3000);
	});
});
