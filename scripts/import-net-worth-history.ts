/**
 * Import net worth history (snapshots from before Tanuki) from a spreadsheet saved as CSV.
 *
 *   npx tsx scripts/import-net-worth-history.ts <configFile> [dbFile] [--dry-run]
 *
 * The config (kept in data/, never committed) names the CSV, its date column, what each
 * column is, and totals to check against. See src/lib/server/import/history.ts.
 */
import { readFileSync } from 'node:fs';
import { formatMoney } from '../src/lib/money.ts';
import { openDb } from '../src/lib/server/db/index.ts';
import { readHistoryCsv, type HistoryImportConfig } from '../src/lib/server/import/history.ts';
import { importHistory } from '../src/lib/server/networth.ts';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const dryRun = process.argv.includes('--dry-run');
const [configFile, dbFile = 'data/tanuki.db'] = args;
if (!configFile) {
	console.error(
		'Usage: npx tsx scripts/import-net-worth-history.ts <configFile> [dbFile] [--dry-run]'
	);
	process.exit(1);
}
const config = JSON.parse(readFileSync(configFile, 'utf8')) as HistoryImportConfig;
const { snapshots, mismatches } = readHistoryCsv(readFileSync(config.csv, 'utf8'), config);
console.log(`${snapshots.length} snapshots, ${snapshots[0]?.date} to ${snapshots.at(-1)?.date}`);
for (const m of mismatches)
	console.log(
		`  ${m.date} ${m.column}: sheet ${formatMoney(m.sheet)}, lines ${formatMoney(m.lines)} (${formatMoney(m.lines - m.sheet)})`
	);
console.log(
	mismatches.length
		? `${mismatches.length} rows don't match their totals.`
		: 'Every checked total matches.'
);
if (!dryRun) {
	importHistory(openDb(dbFile), snapshots);
	console.log(`Imported into ${dbFile}.`);
}
