/** Mortgage what-if, on a made-up mortgage: $300,000 at 5% (Canadian), $800 every 2 weeks. */
import { describe, expect, it } from 'vitest';
import { NO_CHANGES, overLimits, playForward, type LoanNow } from './whatif.ts';

const loan: LoanNow = {
	owed: 30_000_000,
	today: '2026-01-10',
	rateBp: 500,
	compounding: 'semi_annual',
	payment: 80_000,
	frequency: 'biweekly',
	nextDue: '2026-01-16',
	maturityDate: '2029-01-15'
};
const base = playForward(loan);

describe('mortgage what-if', () => {
	it('plays today’s plan forward to the day it’s paid off', () => {
		expect(base.points[0]).toEqual({ date: '2026-01-10', balance: 30_000_000 });
		expect(base.points.at(-1)!.balance).toBe(0);
		expect(base.paidOffOn).toBe(base.points.at(-1)!.date);
		// Every payment is interest plus principal: what was owed, plus interest, less payments.
		const payments = base.points.length - 1;
		expect(30_000_000 + base.interest - (payments - 1) * 80_000).toBeLessThanOrEqual(80_000);
		expect(base.balanceAtRenewal).toBe(
			[...base.points].reverse().find((p) => p.date <= '2029-01-15')!.balance
		);
	});

	it('pays off sooner and saves interest with extra each payment', () => {
		const more = playForward(loan, { ...NO_CHANGES, extra: 10_000 });
		expect(more.paidOffOn! < base.paidOffOn!).toBe(true);
		expect(more.interest).toBeLessThan(base.interest);
		expect(more.points[1].balance).toBe(base.points[1].balance - 10_000);
	});

	it('takes a lump sum off on its date, once or every year', () => {
		const once = playForward(loan, {
			...NO_CHANGES,
			lump: { date: '2026-06-01', amount: 1_000_000, yearly: false }
		});
		const yearly = playForward(loan, {
			...NO_CHANGES,
			lump: { date: '2026-06-01', amount: 1_000_000, yearly: true }
		});
		expect(once.interest).toBeLessThan(base.interest);
		expect(yearly.interest).toBeLessThan(once.interest);
		const after = (p: typeof once, d: string) =>
			[...p.points].reverse().find((x) => x.date <= d)!.balance;
		expect(after(base, '2026-06-10') - after(once, '2026-06-10')).toBeGreaterThan(1_000_000);
	});

	it('resets the payment at renewal so it’s paid off on the same date', () => {
		const higher = playForward(loan, { ...NO_CHANGES, renewalRateBp: 650 });
		expect(higher.paymentAfterRenewal).toBeGreaterThan(80_000);
		expect(higher.paidOffOn).toBe(base.paidOffOn);
		expect(higher.interest).toBeGreaterThan(base.interest);
		expect(higher.balanceAtRenewal).toBe(base.balanceAtRenewal);
		const lower = playForward(loan, { ...NO_CHANGES, renewalRateBp: 350 });
		expect(lower.paymentAfterRenewal).toBeLessThan(80_000);
		expect(lower.paidOffOn).toBe(base.paidOffOn);
	});

	it('says when a payment is too small to ever pay it off', () => {
		expect(playForward(loan, { ...NO_CHANGES, payment: 50_000 }).paidOffOn).toBeNull();
	});

	it('warns when a what-if goes over the lender’s limits', () => {
		const limits = { lumpPerYear: 3_000_000, increasePct: 10 };
		expect(overLimits(loan, { ...NO_CHANGES, extra: 8_000 }, limits)).toEqual([]);
		expect(overLimits(loan, { ...NO_CHANGES, extra: 8_001 }, limits)).toEqual([
			"Paying $880.01 each time is more than your lender's 10% increase allows (up to $880.00)."
		]);
		expect(
			overLimits(
				loan,
				{ ...NO_CHANGES, lump: { date: '2026-06-01', amount: 3_500_000, yearly: false } },
				limits
			)
		).toEqual([
			'The lump sum of $35,000.00 is more than the $30,000.00 a year your lender allows.'
		]);
		expect(
			overLimits(loan, { ...NO_CHANGES, extra: 99_999 }, { lumpPerYear: null, increasePct: null })
		).toEqual([]);
	});
});
