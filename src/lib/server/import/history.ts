/**
 * Net worth history from a spreadsheet of snapshots, saved as CSV: a date column, then one
 * column per account or figure (DESIGN.md D10). A settings file says what each column is;
 * nothing about a particular household is in the code.
 */
import { parse } from 'csv-parse/sync';
import { parseMoney } from '../../money.ts';
import type { HistoryLine } from '../networth.ts';

export interface HistoryImportConfig {
	csv: string;
	dateColumn: string;
	/** Only import dates up to and including this one (Tanuki takes over after it). */
	until?: string;
	/** Each column to import: its group, whether it's a debt (shown negative), and whether
	 * the second total leaves it out. Other columns are ignored. */
	lines: Record<string, { group: string; debt?: boolean; leaveOut?: boolean }>;
	/** Columns in the spreadsheet that are totals, to check the import against: the sum of
	 * all lines, of the lines the second total keeps, or of listed lines. */
	checks?: { column: string; sum: 'all' | 'kept' | string[] }[];
}

export interface HistoryReadResult {
	snapshots: { date: string; lines: HistoryLine[] }[];
	/** Rows where a total in the spreadsheet doesn't match the lines. */
	mismatches: { date: string; column: string; sheet: number; lines: number }[];
}

const cents = (text: string): number | null => {
	const t = text.trim();
	// Blank, or a placeholder like "-": no figure that day.
	if (!/\d/.test(t)) return null;
	const n = Number(t.replace(/[$,]/g, ''));
	return Number.isFinite(n) ? Math.round(n * 100) : parseMoney(t);
};

export function readHistoryCsv(text: string, config: HistoryImportConfig): HistoryReadResult {
	const rows = parse(text, { columns: true, bom: true, skip_empty_lines: true }) as Record<
		string,
		string
	>[];
	const result: HistoryReadResult = { snapshots: [], mismatches: [] };
	for (const row of rows) {
		const date = (row[config.dateColumn] ?? '').trim();
		if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
		if (config.until && date > config.until) continue;
		const lines: HistoryLine[] = [];
		for (const [column, how] of Object.entries(config.lines)) {
			const value = cents(row[column] ?? '');
			if (value === null || value === 0) continue;
			lines.push({
				line: column,
				group: how.group,
				amount: how.debt ? -Math.abs(value) : value,
				leaveOut: !!how.leaveOut
			});
		}
		result.snapshots.push({ date, lines });
		for (const check of config.checks ?? []) {
			const sheet = cents(row[check.column] ?? '');
			if (sheet === null) continue;
			const counted = lines.filter((l) =>
				check.sum === 'all' ? true : check.sum === 'kept' ? !l.leaveOut : check.sum.includes(l.line)
			);
			const total = counted.reduce((s, l) => s + l.amount, 0);
			if (Math.abs(total - sheet) > 1)
				result.mismatches.push({ date, column: check.column, sheet, lines: total });
		}
	}
	return result;
}
