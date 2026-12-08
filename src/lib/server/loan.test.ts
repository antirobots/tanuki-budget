/** Loans with a payment schedule (D5). */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from './db/index.ts';
import {
	firstDueAfter,
	interestFor,
	LoanProblem,
	loanSummary,
	setLenderBalance,
	setLoanLimits,
	setUpLoan,
	stepDue,
	syncLoan,
	type LoanSetup
} from './loan.ts';

let db: DB;
const LOAN = 2;
const balanceOf = () =>
	db
		.prepare('SELECT SUM(amount) FROM transactions WHERE account_id = ?')
		.pluck()
		.get(LOAN) as number;

beforeEach(() => {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO accounts (id, name, kind, on_budget) VALUES (1, 'Chequing', 'cash', 1), (2, 'Mortgage', 'loan', 0);
		INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source) VALUES
		  (2, '2026-10-20', 'Starting Balance', -40000000, 'reconciled', 'opening', 'ynab'),
		  -- reconciliations from before, replaced once the schedule takes over
		  (2, '2026-11-01', 'Reconciliation', 42381, 'reconciled', 'adjustment', 'ynab');
	`);
});

// A made-up fixed mortgage at 4.5% compounded twice a year, paid every two weeks.
const fixed: LoanSetup = {
	rateBp: 450,
	compounding: 'semi_annual',
	payment: 100000,
	frequency: 'biweekly',
	nextDue: '2026-12-18',
	maturityDate: '2029-09-11'
};

describe('the schedule', () => {
	it('steps by week, two weeks or month, back and forward', () => {
		expect(stepDue('2026-12-18', 'biweekly', -4)).toBe('2026-10-23');
		expect(stepDue('2027-01-31', 'monthly', 1)).toBe('2027-02-28');
		expect(firstDueAfter('2026-12-18', 'biweekly', '2026-10-20')).toBe('2026-10-23');
		expect(firstDueAfter('2026-12-18', 'biweekly', '2026-12-04')).toBe('2026-12-18');
	});

	it('works out interest daily, compounded twice a year', () => {
		expect(interestFor(40000000, 450, 'semi_annual', 14)).toBe(68334);
	});
});

describe('a loan with payments', () => {
	it("splits each payment and lands on the lender's balance to the cent", () => {
		setUpLoan(db, LOAN, fixed, { date: '2026-10-20', owed: 40000000 }, '2026-12-05');
		const s = loanSummary(db, LOAN, '2026-12-05')!;
		expect(s.payments.map((p) => [p.dueDate, p.interest, p.principal, p.balanceAfter])).toEqual([
			['2026-12-04', 68172, 31828, 39873012],
			['2026-11-20', 68226, 31774, 39904840],
			['2026-11-06', 68280, 31720, 39936614],
			['2026-10-23', 68334, 31666, 39968334]
		]);
		expect(s.owed).toBe(39873012);
		expect(balanceOf()).toBe(-39873012); // the old reconciliation is gone
		expect(s.nextDue).toBe('2026-12-18');
		expect(s.upcoming[0]).toMatchObject({ dueDate: '2026-12-18', interest: 68117 });
		expect(s.interestThisYear).toBe(68172 + 68226 + 68280 + 68334);
		expect(s.paidOffOn! > '2050-01-01').toBe(true);
	});

	it('adds each payment as it falls due, once', () => {
		setUpLoan(db, LOAN, fixed, { date: '2026-12-05', owed: 39873012 }, '2026-12-05');
		expect(loanSummary(db, LOAN, '2026-12-05')!.payments).toEqual([]);
		syncLoan(db, LOAN, '2026-12-18');
		syncLoan(db, LOAN, '2026-12-18');
		const s = loanSummary(db, LOAN, '2026-12-18')!;
		expect(s.payments).toHaveLength(1);
		expect(s.payments[0]).toMatchObject({ dueDate: '2026-12-18', principal: 100000 - 68117 });
	});

	it("corrects to the lender's balance and works out the later payments again", () => {
		setUpLoan(db, LOAN, fixed, { date: '2026-10-20', owed: 40000000 }, '2026-12-05');
		// An extra $1,000 the lender applied that Tanuki didn't know about.
		setLenderBalance(db, LOAN, '2026-11-25', 39804840, '2026-12-05');
		const s = loanSummary(db, LOAN, '2026-12-05')!;
		expect(s.lenderBalances[0]).toEqual({ date: '2026-11-25', owed: 39804840, correction: 100000 });
		const dec = s.payments[0];
		expect(dec.dueDate).toBe('2026-12-04');
		expect(dec.interest).toBe(interestFor(39804840, 450, 'semi_annual', 14));
		expect(s.owed).toBe(39804840 - dec.principal);
	});

	it('only a loan account takes payments', () => {
		expect(() => setUpLoan(db, 1, fixed, { date: '2026-12-05', owed: 1 }, '2026-12-05')).toThrow(
			LoanProblem
		);
	});
});

describe("the lender's prepayment limits", () => {
	it('are saved with the loan, either left blank', () => {
		expect(() => setLoanLimits(db, LOAN, { lumpPerYear: 100, increasePct: null })).toThrow(
			LoanProblem
		);
		setUpLoan(db, LOAN, fixed, { date: '2026-10-20', owed: 40000000 }, '2026-12-05');
		expect(loanSummary(db, LOAN, '2026-12-05')!.limits).toEqual({
			lumpPerYear: null,
			increasePct: null
		});
		setLoanLimits(db, LOAN, { lumpPerYear: 4_000_000, increasePct: 100 });
		expect(loanSummary(db, LOAN, '2026-12-05')!.limits).toEqual({
			lumpPerYear: 4_000_000,
			increasePct: 100
		});
		// Changing the payment details keeps them.
		setUpLoan(db, LOAN, fixed, { date: '2026-10-20', owed: 40000000 }, '2026-12-05');
		expect(loanSummary(db, LOAN, '2026-12-05')!.limits.increasePct).toBe(100);
	});
});
