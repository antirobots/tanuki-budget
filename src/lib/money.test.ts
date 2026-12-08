import { describe, expect, it } from 'vitest';
import { balanceAlarm, formatMoney, parseMoney, splitShare } from './money';

describe('parseMoney', () => {
	it.each([
		['$0.00', 0],
		['$11.62', 1162],
		['-$1937.32', -193732],
		['$-5.10', -510],
		['$1,234.5', 123450],
		['', 0],
		['123456.78', 12345678]
	])('%s → %i', (input, cents) => {
		expect(parseMoney(input)).toBe(cents);
	});

	it('rejects garbage rather than guessing', () => {
		expect(() => parseMoney('$12.345')).toThrow();
		expect(() => parseMoney('abc')).toThrow();
	});
});

describe('splitShare', () => {
	it('splits even amounts exactly at 50%', () => {
		expect(splitShare(-7980)).toEqual({ self: -3990, partner: -3990 });
	});

	it('gives the odd cent to you by default, matching the YNAB history', () => {
		// A $2.23 purchase: you $1.12, your partner $1.11
		expect(splitShare(-223)).toEqual({ self: -112, partner: -111 });
	});

	it('can give the odd cent to the partner instead', () => {
		expect(splitShare(-223, 50, 'partner')).toEqual({ self: -111, partner: -112 });
	});

	it('supports other percentages', () => {
		expect(splitShare(-10000, 60)).toEqual({ self: -4000, partner: -6000 });
		expect(splitShare(-1000, 33)).toEqual({ self: -670, partner: -330 });
		expect(splitShare(-1000, 0)).toEqual({ self: -1000, partner: 0 });
	});

	it('works for refunds too', () => {
		expect(splitShare(4664)).toEqual({ self: 2332, partner: 2332 });
		expect(splitShare(1)).toEqual({ self: 1, partner: 0 });
	});

	it('always adds back up to the original amount', () => {
		for (const pct of [0, 33, 50, 67, 100])
			for (const a of [-1, -2, -3, -99999, 0, 5, 12345]) {
				const { self, partner } = splitShare(a, pct);
				expect(self + partner).toBe(a);
			}
	});

	it('rejects impossible percentages', () => {
		expect(() => splitShare(100, 101)).toThrow();
	});
});

describe('formatMoney', () => {
	it('formats with thousands separators and sign', () => {
		expect(formatMoney(-12345678)).toBe('-$123,456.78');
		expect(formatMoney(5)).toBe('$0.05');
	});
});

describe('balanceAlarm', () => {
	it('is red when an account that should hold money is below zero', () => {
		expect(balanceAlarm(-100, 'cash')).toBe(true);
		expect(balanceAlarm(-100, 'investment')).toBe(true);
		expect(balanceAlarm(-100, 'tracking')).toBe(true);
	});
	it('is never red for a card or loan that is owed money, its normal state', () => {
		expect(balanceAlarm(-100, 'credit')).toBe(false);
		expect(balanceAlarm(-50_000_000, 'loan')).toBe(false);
	});
	it('is never red at zero or above', () => {
		expect(balanceAlarm(0, 'cash')).toBe(false);
		expect(balanceAlarm(500, 'credit')).toBe(false);
	});
});
