import { parse } from 'csv-parse/sync';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseMoney, type Cents } from '../../../money';

export interface RegisterRow {
	/** Position in the export file; used to keep split lines together. */
	index: number;
	account: string;
	date: string; // ISO
	payee: string;
	group: string;
	category: string;
	memo: string;
	amount: Cents;
	cleared: string;
}

export interface PlanRow {
	month: string; // 'YYYY-MM'
	group: string;
	category: string;
	assigned: Cents;
	activity: Cents;
	available: Cents;
}

/**
 * YNAB's export occasionally contains invalid UTF-8 (emoji cut in half). Decoding
 * non-fatally turns the broken bytes into U+FFFD; categories.ts repairs the names.
 */
function readCsv(path: string): Record<string, string>[] {
	const text = new TextDecoder('utf-8', { fatal: false }).decode(readFileSync(path));
	return parse(text, { columns: true, bom: true, skip_empty_lines: true }) as Record<
		string,
		string
	>[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function usDateToIso(d: string): string {
	const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d);
	if (!m) throw new Error(`Unexpected date format: ${d}`);
	return `${m[3]}-${m[1]}-${m[2]}`;
}

function monthToIso(m: string): string {
	const [mon, year] = m.split(' ');
	const i = MONTHS.indexOf(mon);
	if (i < 0) throw new Error(`Unexpected month: ${m}`);
	return `${year}-${String(i + 1).padStart(2, '0')}`;
}

export function parseRegister(path: string): RegisterRow[] {
	return readCsv(path).map((r, index) => ({
		index,
		account: r['Account'],
		date: usDateToIso(r['Date']),
		payee: r['Payee'],
		group: r['Category Group'],
		category: r['Category'],
		memo: r['Memo'],
		amount: parseMoney(r['Inflow']) - parseMoney(r['Outflow']),
		cleared: r['Cleared']
	}));
}

export function parsePlan(path: string): PlanRow[] {
	return readCsv(path).map((r) => ({
		month: monthToIso(r['Month']),
		group: r['Category Group'],
		category: r['Category'],
		assigned: parseMoney(r['Assigned']),
		activity: parseMoney(r['Activity']),
		available: parseMoney(r['Available'])
	}));
}

/** Find the Register and Plan CSVs in an unzipped YNAB export folder. */
export function readExportFolder(dir: string): { register: RegisterRow[]; plan: PlanRow[] } {
	const files = readdirSync(dir);
	const find = (suffix: string) => {
		const f = files.find((x) => x.endsWith(suffix));
		if (!f) throw new Error(`No "*${suffix}" in ${dir}`);
		return join(dir, f);
	};
	return { register: parseRegister(find('Register.csv')), plan: parsePlan(find('Plan.csv')) };
}
