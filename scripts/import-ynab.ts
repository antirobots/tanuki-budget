/**
 * Import a YNAB export into a fresh Tanuki database.
 *
 *   npx tsx scripts/import-ynab.ts [exportDir] [configFile] [dbFile] [--force]
 *
 * Defaults: data/ynab, data/import-config.json, data/tanuki.db
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { formatMoney } from '../src/lib/money';
import { openDb } from '../src/lib/server/db';
import { convertYnab, type ImportConfig } from '../src/lib/server/import/ynab/convert';
import { readExportFolder } from '../src/lib/server/import/ynab/read';
import { writeImport } from '../src/lib/server/import/ynab/write';
import { accountBalance } from '../src/lib/server/ledger';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const force = process.argv.includes('--force');
const [exportDir = 'data/ynab', configFile = 'data/import-config.json', dbFile = 'data/tanuki.db'] =
	args;

if (existsSync(dbFile)) {
	if (!force) {
		console.error(`${dbFile} already exists. Re-run with --force to replace it.`);
		process.exit(1);
	}
	for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) rmSync(f, { force: true });
}

const config = JSON.parse(readFileSync(configFile, 'utf8')) as ImportConfig;
const { register, plan } = readExportFolder(exportDir);
const result = convertYnab(register, plan, config);
const db = openDb(dbFile);
writeImport(db, result);

const asOf = config.exportDate;
console.log(
	`Imported ${result.transactions.length} transactions from ${register.length} YNAB rows`
);
console.log(
	`  ${result.scheduled.length} scheduled, ${result.categories.length} categories, ${result.accounts.length} accounts\n`
);
console.log(`Balances on ${asOf}:`);
for (const a of result.accounts.filter((x) => !x.closed)) {
	console.log(
		`  ${a.name.padEnd(28)} ${formatMoney(accountBalance(db, a.name, asOf)).padStart(15)}`
	);
}
console.log('\nPartner balances start at cutover from a number you confirm (DESIGN.md P2).');

const byCode = new Map<string, { n: number; total: number }>();
for (const i of result.issues) {
	const s = byCode.get(i.code) ?? { n: 0, total: 0 };
	s.n += 1;
	s.total += i.amount ?? 0;
	byCode.set(i.code, s);
}
console.log('\nThings to review:');
for (const [code, s] of byCode)
	console.log(`  ${code.padEnd(26)} ${String(s.n).padStart(4)}   ${formatMoney(s.total)}`);
db.close();
