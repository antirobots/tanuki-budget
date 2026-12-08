import { describe, expect, it } from 'vitest';
import { paceText } from './pace.ts';
import type { Pace } from './server/pace.ts';

const now = (over: Partial<Pace>): Pace => ({
	month: '2026-12',
	days: 31,
	through: 8,
	budget: 320000,
	spentByDay: [],
	usualByDay: null,
	spent: 0,
	budgetSoFar: 0,
	ahead: 0,
	perDayLeft: 1000,
	final: false,
	...over
});

describe('what the budget page says about pace', () => {
	it('says how far ahead or under pace, and what is left a day', () => {
		expect(paceText(now({ ahead: 29000, perDayLeft: 9700 }))).toBe(
			'Everyday: $290.00 ahead of pace · about $97.00 a day left'
		);
		expect(paceText(now({ ahead: -1000, perDayLeft: 1000 }))).toBe(
			'Everyday: $10.00 under pace · about $10.00 a day left'
		);
		expect(paceText(now({ ahead: 0, perDayLeft: 1000 }))).toBe(
			'Everyday: right on pace · about $10.00 a day left'
		);
	});

	it('says nothing is left once spending passes the budget', () => {
		expect(paceText(now({ budget: 4000, spent: 4500, ahead: 500, perDayLeft: 0 }))).toBe(
			'Everyday: $5.00 ahead of pace · nothing left'
		);
	});

	it('gives a finished month its result', () => {
		expect(paceText(now({ final: true, spent: 331000, budget: 320000, perDayLeft: null }))).toBe(
			'Everyday: spent $3,310.00 of $3,200.00 · $110.00 over'
		);
		expect(paceText(now({ final: true, spent: 300000, budget: 320000, perDayLeft: null }))).toBe(
			'Everyday: spent $3,000.00 of $3,200.00 · $200.00 under'
		);
	});

	it('says when nothing was assigned, and nothing without a budget', () => {
		expect(paceText(now({ budget: 0, spent: 4500, ahead: 4500, perDayLeft: 0 }))).toBe(
			'Everyday: $45.00 spent, nothing assigned'
		);
		expect(paceText(now({ budget: null, budgetSoFar: null, ahead: null, perDayLeft: null }))).toBe(
			null
		);
	});
});
