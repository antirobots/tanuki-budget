import { parse } from 'csv-parse/sync';
import { parseMoney } from '../../../money.ts';
import type { CsvProfile } from './profiles.ts';
import type { BankRow, ParsedBankFile } from './types.ts';

function readRows(text: string): string[][] {
	return parse(text, {
		bom: true,
		skip_empty_lines: true,
		relax_column_count: true,
		trim: true
	}) as string[][];
}

const toRecord = (names: string[], row: string[]) =>
	Object.fromEntries(names.map((n, i) => [n, row[i] ?? '']));

/**
 * Find the profile for a CSV and turn its rows into records keyed by column name.
 * Profiles with headers match on column names; header-less ones match on the shape of
 * the first row. Header profiles are tried first.
 */
export function matchCsv(
	text: string,
	profiles: CsvProfile[]
):
	| { profile: CsvProfile; records: Record<string, string>[] }
	| { profile: null; headers: string[] } {
	const rows = readRows(text);
	const first = rows[0] ?? [];
	const have = new Set(first);
	for (const p of profiles) {
		if (p.requiredHeaders && p.requiredHeaders.every((h) => have.has(h)))
			return { profile: p, records: rows.slice(1).map((r) => toRecord(first, r)) };
	}
	for (const p of profiles) {
		const h = p.headerless;
		if (
			h &&
			first.length >= h.firstRow.length &&
			first.length <= h.columns.length &&
			h.firstRow.every((re, i) => new RegExp(re).test(first[i]))
		)
			return { profile: p, records: rows.map((r) => toRecord(h.columns, r)) };
	}
	return { profile: null, headers: first };
}

function toIsoDate(value: string, format: CsvProfile['date']['format']): string {
	const v = value.trim();
	const pad = (n: string) => n.padStart(2, '0');
	let m: RegExpExecArray | null;
	if (format === 'YYYY-MM-DD' && (m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v)))
		return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
	if (format === 'M/D/YYYY' && (m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v)))
		return `${m[3]}-${pad(m[1])}-${pad(m[2])}`;
	if (format === 'D/M/YYYY' && (m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v)))
		return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
	throw new Error(`Date "${value}" doesn't match ${format}`);
}

const cell = (r: Record<string, string>, col: string | undefined) =>
	col ? (r[col] ?? '').trim() : '';

export function parseCsvWithProfile(
	records: Record<string, string>[],
	p: CsvProfile
): ParsedBankFile {
	const rows: BankRow[] = [];
	const seen = new Map<string, number>();
	let accountRef: string | null = null;

	for (const r of records) {
		if (p.skip && p.skip.equals.includes(cell(r, p.skip.column))) continue;
		const dateText = cell(r, p.date.column);
		if (!dateText) continue;

		const date = toIsoDate(dateText, p.date.format);
		let amount: number;
		if ('column' in p.amount) {
			amount = parseMoney(cell(r, p.amount.column)) * (p.amount.sign ?? 1);
		} else {
			amount = parseMoney(cell(r, p.amount.inColumn)) - parseMoney(cell(r, p.amount.outColumn));
		}
		amount += 0; // no -0

		const payee = p.payee.map((c) => cell(r, c)).find((v) => v) ?? '';
		const memo = (p.memo ?? [])
			.map((c) => cell(r, c))
			.filter(Boolean)
			.join(' · ');
		accountRef ??= cell(r, p.account) || null;

		// Without a bank ID, identity is the row's contents plus how many identical rows
		// came before it in this file (two $10.93 beers on the same night are two rows).
		let ref = cell(r, p.idColumn);
		if (ref) ref = `id:${ref}`;
		else {
			const base = `${date}|${cell(r, p.time)}|${amount}|${payee}`;
			const n = (seen.get(base) ?? 0) + 1;
			seen.set(base, n);
			ref = `row:${base}|${n}`;
		}

		const pending = p.pending ? cell(r, p.pending.column) === p.pending.equals : false;
		rows.push({ date, amount, payee, memo, ref, pending });
	}
	return { format: p.id, accountRef, rows, balance: null };
}
