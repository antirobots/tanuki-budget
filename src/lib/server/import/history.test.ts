import { describe, expect, it } from 'vitest';
import { readHistoryCsv } from './history.ts';

const csv = `Date,Chequing,Pension,House,Mortgage,Total,Notes
2025-01-15,1000.50,20000,-,,"21,000.50",x
2025-01-31,1200,20500,500000,450000,71700,
2025-02-15,1300,21000,500000,449000,73300,
not a date,1,2,3,4,5,
`;

describe('history from a spreadsheet', () => {
	const config = {
		csv: 'x.csv',
		dateColumn: 'Date',
		lines: {
			Chequing: { group: 'Cash' },
			Pension: { group: 'Locked', leaveOut: true },
			House: { group: 'Home' },
			Mortgage: { group: 'Home', debt: true }
		},
		checks: [{ column: 'Total', sum: 'all' as const }]
	};

	it('reads each dated row into lines, debts negative, empty cells skipped', () => {
		const r = readHistoryCsv(csv, config);
		expect(r.snapshots.map((s) => s.date)).toEqual(['2025-01-15', '2025-01-31', '2025-02-15']);
		expect(r.snapshots[1].lines).toEqual([
			{ line: 'Chequing', group: 'Cash', amount: 120000, leaveOut: false },
			{ line: 'Pension', group: 'Locked', amount: 2050000, leaveOut: true },
			{ line: 'House', group: 'Home', amount: 50000000, leaveOut: false },
			{ line: 'Mortgage', group: 'Home', amount: -45000000, leaveOut: false }
		]);
	});

	it("checks each row against the sheet's own total, and stops at the last date", () => {
		const r = readHistoryCsv(csv, { ...config, until: '2025-01-31' });
		expect(r.snapshots).toHaveLength(2);
		expect(r.mismatches).toEqual([]);
		const wrong = readHistoryCsv(csv.replace('73300', '73000'), config);
		expect(wrong.mismatches).toEqual([
			{ date: '2025-02-15', column: 'Total', sheet: 7300000, lines: 7330000 }
		]);
	});
});
