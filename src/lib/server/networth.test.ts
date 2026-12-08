/** Net worth (D10, D11), with a made-up household: me and partner Sam. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from './db/index.ts';
import {
	addGroup,
	arrangeAccount,
	accountHistory,
	chartDates,
	historyLines,
	importHistory,
	linkHistoryLines,
	netWorthHistory,
	netWorthOn,
	NetWorthProblem,
	saveGroup,
	setLeaveOutLabel,
	updateBalance
} from './networth.ts';

let db: DB;
beforeEach(() => {
	db = openDb(':memory:');
	db.exec(`
		INSERT INTO people VALUES ('me', 'Me', 1), ('sam', 'Sam', 0);
		INSERT INTO accounts (id, name, kind, on_budget, role, partner_id, partner_share_pct) VALUES
		  (1, 'Chequing', 'cash', 1, NULL, NULL, NULL),
		  (2, 'Shared card', 'credit', 1, 'split', 'sam', 50),
		  (3, 'Pension', 'investment', 0, NULL, NULL, NULL),
		  (4, 'House', 'tracking', 0, NULL, NULL, NULL),
		  (5, 'Mortgage', 'loan', 0, NULL, NULL, NULL);
		INSERT INTO transactions (account_id, date, amount, cleared, kind, partner_share, source) VALUES
		  (1, '2026-01-01', 500000, 'cleared', 'opening', 0, 'manual'),
		  (2, '2026-02-03', -20000, 'cleared', 'regular', -10000, 'manual'),
		  (3, '2026-01-01', 3000000, 'cleared', 'opening', 0, 'manual'),
		  (4, '2026-01-01', 60000000, 'cleared', 'opening', 0, 'manual'),
		  (5, '2026-01-01', -45000000, 'cleared', 'opening', 0, 'manual');
		INSERT INTO partner_balance_entries (person_id, date, kind, amount) VALUES ('sam', '2026-01-31', 'start', 0);
	`);
});

const group = (n: ReturnType<typeof netWorthOn>, name: string) =>
	n.groups.find((g) => g.name === name)!;

describe('net worth on a date', () => {
	it('counts every account, cards as debts and what the partner owes as an asset', () => {
		const n = netWorthOn(db, '2026-02-28');
		// 5,000 + 30,000 + 600,000 − 450,000 − 200 (card) + 100 (Sam's half)
		expect(n.total).toBe(500000 + 3000000 + 60000000 - 45000000 - 20000 + 10000);
		expect(group(n, 'Debts').lines.map((l) => [l.name, l.amount])).toEqual([
			['Mortgage', -45000000],
			['Shared card', -20000],
			['Sam owes you', 10000]
		]);
		expect(n.withoutLeftOut).toBe(n.total);
	});

	it('arranges accounts in groups, with a share and a second total', () => {
		const home = addGroup(db, 'Home');
		arrangeAccount(db, 4, home, false);
		arrangeAccount(db, 5, home, false);
		saveGroup(db, home, 'Home', 50);
		arrangeAccount(db, 3, 2, true);
		setLeaveOutLabel(db, 'Without the pension');
		const n = netWorthOn(db, '2026-02-28');
		expect(group(n, 'Home')).toMatchObject({ total: 15000000, sharePct: 50 });
		expect(n.withoutLeftOut).toBe(n.total - 3000000);
		expect(n.leaveOutLabel).toBe('Without the pension');
		expect(() => addGroup(db, 'Home')).toThrow(NetWorthProblem);
	});

	it('takes a balance by hand for accounts without downloads, as of a date', () => {
		updateBalance(db, 3, '2026-03-15', 3250000);
		const pension = (d: string) =>
			netWorthOn(db, d).groups[1].lines.find((l) => l.name === 'Pension');
		expect(pension('2026-03-14')).toMatchObject({ amount: 3000000 });
		expect(pension('2026-03-15')).toMatchObject({
			amount: 3250000,
			byHand: true,
			updatedOn: '2026-03-15'
		});
		expect(() => updateBalance(db, 1, '2026-03-15', 1)).toThrow(NetWorthProblem);
	});
});

describe('the chart', () => {
	it('has the 15th and last day of each month, then every day of the last 92', () => {
		const dates = chartDates('2025-09-20', '2026-03-10');
		expect(dates.slice(0, 6)).toEqual([
			'2025-09-30',
			'2025-10-15',
			'2025-10-31',
			'2025-11-15',
			'2025-11-30',
			'2025-12-09'
		]);
		expect(dates.slice(5)).toHaveLength(92);
		expect(dates.at(-1)).toBe('2026-03-10');
		expect(new Set(dates).size).toBe(dates.length);
	});

	it('uses imported history up to its last date, then live figures', () => {
		importHistory(db, [
			{
				date: '2025-12-31',
				lines: [
					{ line: 'Old savings', group: 'Cash', amount: 100000, leaveOut: false },
					{ line: 'Pension', group: 'Locked', amount: 2000000, leaveOut: true }
				]
			}
		]);
		const points = netWorthHistory(db, '2026-01-20');
		expect(points[0]).toEqual({
			date: '2025-12-31',
			total: 2100000,
			withoutLeftOut: 100000,
			imported: true,
			// Each group's total, for the chart's group lines.
			groups: { Cash: 100000, Locked: 2000000 }
		});
		// Live from the day after, a point a day (recent days).
		const live = points.slice(1).map((p) => p.date);
		expect(live).toHaveLength(20);
		expect([live[0], live.at(-1)]).toEqual(['2026-01-01', '2026-01-20']);
		expect(points.at(-1)).toMatchObject({
			imported: false,
			total: 500000 + 3000000 + 60000000 - 45000000
		});
	});

	it('draws each account from its own records, from its first one', () => {
		const dates = ['2025-01-01', '2026-01-15', '2026-01-20'];
		const series = accountHistory(db, dates, '2026-01-20');
		expect(series.length).toBeGreaterThan(0);
		for (const s of series) {
			const first = db
				.prepare('SELECT MIN(date) FROM transactions WHERE account_id = ?')
				.pluck()
				.get(s.id) as string;
			const today = db
				.prepare('SELECT SUM(amount) FROM transactions WHERE account_id = ?')
				.pluck()
				.get(s.id) as number;
			expect(s.values.at(-1)).toBe(today);
			dates.forEach((d, i) => {
				if (d < first) expect(s.values[i]).toBeNull();
			});
		}
	});

	it('guesses which account an old line was, and draws it from that line before its records', () => {
		const old = (date: string, amount: number) => ({
			date,
			lines: [
				{ line: 'Pension plan', group: 'Locked', amount, leaveOut: false },
				{ line: 'chequing', group: 'Cash', amount: 400000, leaveOut: false },
				{ line: 'Old car loan', group: 'Debts', amount: -100000, leaveOut: false }
			]
		});
		// The pension line's last figure is the pension's balance that day; chequing has its name.
		importHistory(db, [
			old('2025-11-15', 2500000),
			old('2025-11-30', 0),
			old('2026-01-01', 3000000)
		]);
		const lines = historyLines(db, '2026-01-20');
		const guess = (l: string) => lines.find((x) => x.line === l)!.guess;
		expect(guess('Pension plan')).toBe(3);
		expect(guess('chequing')).toBe(1);
		expect(guess('Old car loan')).toBeNull();
		expect(lines.every((l) => l.accountId === null)).toBe(true);

		linkHistoryLines(db, [{ line: 'Pension plan', accountId: 3 }]);
		expect(historyLines(db, '2026-01-20').find((l) => l.line === 'Pension plan')!.accountId).toBe(
			3
		);
		const dates = ['2025-11-01', '2025-11-15', '2025-11-30', '2026-01-01', '2026-01-20'];
		const pension = accountHistory(db, dates, '2026-01-20').find((s) => s.id === 3)!;
		// Nothing before the line starts; a date the line left out was $0; then its own records.
		expect(pension.values).toEqual([null, 2500000, 0, 3000000, 3000000]);

		linkHistoryLines(db, [{ line: 'Pension plan', accountId: null }]);
		expect(accountHistory(db, dates, '2026-01-20').find((s) => s.id === 3)!.values[1]).toBeNull();
		expect(() => linkHistoryLines(db, [{ line: 'Nope', accountId: 1 }])).toThrow(NetWorthProblem);
	});
});
