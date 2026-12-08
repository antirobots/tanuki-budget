/**
 * Arrange the net worth page from a settings file: groups (in order, with a share if
 * shared), which group each account is in, the second total's name, and any accounts to
 * add (e.g. a home's value). For setting up from an old spreadsheet; afterwards the page's
 * "Arrange groups" does the same.
 *
 *   npx tsx scripts/arrange-net-worth.ts <configFile> [dbFile]
 *
 * The config lives in data/ (never committed).
 */
import { readFileSync } from 'node:fs';
import { parseMoney } from '../src/lib/money.ts';
import { openDb } from '../src/lib/server/db/index.ts';
import {
	addGroup,
	arrangeAccount,
	saveGroup,
	setLeaveOutLabel,
	updateBalance
} from '../src/lib/server/networth.ts';

interface Config {
	leaveOutLabel?: string;
	groups: { name: string; sharePct?: number }[];
	newAccounts?: { name: string; kind: 'tracking' | 'investment'; balance: string; date: string }[];
	accounts: Record<string, { group: string; leaveOut?: boolean }>;
}

const [configFile, dbFile = 'data/tanuki.db'] = process.argv.slice(2);
if (!configFile) {
	console.error('Usage: npx tsx scripts/arrange-net-worth.ts <configFile> [dbFile]');
	process.exit(1);
}
const config = JSON.parse(readFileSync(configFile, 'utf8')) as Config;
const db = openDb(dbFile);

db.transaction(() => {
	if (config.leaveOutLabel) setLeaveOutLabel(db, config.leaveOutLabel);
	const ids = new Map<string, number>();
	config.groups.forEach((g, i) => {
		const id =
			(db.prepare('SELECT id FROM net_worth_groups WHERE name = ?').pluck().get(g.name) as
				number | undefined) ?? addGroup(db, g.name);
		saveGroup(db, id, g.name, g.sharePct ?? null);
		db.prepare('UPDATE net_worth_groups SET sort = ? WHERE id = ?').run(i + 1, id);
		ids.set(g.name, id);
	});
	// Groups not in the file go after the others.
	db.prepare(
		'UPDATE net_worth_groups SET sort = sort + 1000 WHERE name NOT IN (SELECT value FROM json_each(?))'
	).run(JSON.stringify(config.groups.map((g) => g.name)));
	for (const a of config.newAccounts ?? []) {
		if (db.prepare('SELECT 1 FROM accounts WHERE name = ?').get(a.name)) continue;
		const id = Number(
			db
				.prepare(`INSERT INTO accounts (name, kind, on_budget) VALUES (?, ?, 0)`)
				.run(a.name, a.kind).lastInsertRowid
		);
		updateBalance(db, id, a.date, parseMoney(a.balance));
		console.log(`Added ${a.name}: ${a.balance} on ${a.date}`);
	}
	for (const [name, how] of Object.entries(config.accounts)) {
		const id = db.prepare('SELECT id FROM accounts WHERE name = ?').pluck().get(name) as
			number | undefined;
		const group = ids.get(how.group);
		if (!id) throw new Error(`No account called "${name}"`);
		if (!group) throw new Error(`"${how.group}" isn't one of the groups in the file`);
		arrangeAccount(db, id, group, !!how.leaveOut);
	}
})();
console.log('Arranged.');
