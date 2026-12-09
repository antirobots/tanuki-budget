/**
 * Bringing bank downloads into the ledger (DESIGN.md D6). New rows land unapproved in the
 * inbox but count toward balances straight away. Steps, per file:
 *
 * 1. Rows already imported (same bank ref) are skipped; a pending row that has cleared
 *    is marked cleared. So is a row the bank has given a new ref since the last download.
 * 2. A row that matches an existing transaction from elsewhere (the YNAB history, typed
 *    in by hand) on amount within a few days is linked to it, not added again. So is a
 *    row already brought in the other way (SimpleFIN for a downloaded file's row, or the
 *    reverse): from then on SimpleFIN's ID is the one remembered.
 * 3. Everything else is added with a suggested payee and category. On a split account
 *    the partner's share is filled in (D2); money arriving on a split account or pot from
 *    outside your accounts is the partner's payment or contribution (D3, D4).
 * 4. Pending rows the bank no longer lists are removed (the bank replaced them).
 * 5. The file's balance, if it has one, is compared with Tanuki's.
 *
 * After all files in an upload: new rows that mirror each other across two of your
 * accounts become one transfer. Then a new row whose bank description has always meant
 * a transfer to one particular account becomes one, joined to the other side if that is
 * already there (even approved), or with the other side added for its download to find.
 */
import { randomUUID } from 'node:crypto';
import { splitShare } from '../../money.ts';
import type { DB } from '../db/index.ts';
import { balanceAgrees, parseBankFile, type ParsedBankFile } from '../import/bank/index.ts';
import { recordBankBalance } from '../bankbalance.ts';
import { PayeeSuggester, sameDescription } from './payees.ts';
import { ruleFor, tagFromRule } from './rules.ts';

const MATCH_DAYS = 3;
const DUPLICATE_DAYS = 10;
/** How far a bank row can be from a scheduled transaction's date, and its amount from the
 * scheduled amount (with the same payee), and still be that transaction. */
const SCHEDULED_MATCH_DAYS = 7;
const SCHEDULED_AMOUNT_SLACK = 0.25;
export const TRANSFER_DAYS = 4;

export interface UploadedFile {
	name: string;
	bytes: Uint8Array;
}

/**
 * Take an upload of one or more bank files. Returns the batch id. With `accountId` (an
 * upload from that account's page) every file goes into that account, unless the file
 * names an account Tanuki already knows as a different one.
 */
export function receiveFiles(db: DB, files: UploadedFile[], options: { accountId?: number } = {}) {
	const batch = `${new Date().toISOString()}-${randomUUID().slice(0, 8)}`;
	db.transaction(() => {
		for (const f of files) {
			let parsed: ParsedBankFile;
			try {
				parsed = parseBankFile(f.bytes);
			} catch (e) {
				db.prepare(
					`INSERT INTO import_files (batch, filename, format, status, error)
					 VALUES (?, ?, '', 'failed', ?)`
				).run(batch, f.name, (e as Error).message);
				continue;
			}
			const known = parsed.accountRef
				? (db
						.prepare('SELECT account_id FROM account_file_refs WHERE ref = ?')
						.pluck()
						.get(parsed.accountRef) as number | undefined)
				: undefined;
			if (options.accountId && known !== undefined && known !== options.accountId) {
				const name = db.prepare('SELECT name FROM accounts WHERE id = ?').pluck().get(known);
				db.prepare(
					`INSERT INTO import_files (batch, filename, format, account_ref, status, error)
					 VALUES (?, ?, ?, ?, 'failed', ?)`
				).run(
					batch,
					f.name,
					parsed.format,
					parsed.accountRef,
					`This file is from ${name as string}, not this account.`
				);
				continue;
			}
			const fileId = Number(
				db
					.prepare(
						`INSERT INTO import_files (batch, filename, format, account_ref, status, parsed)
						 VALUES (?, ?, ?, ?, 'needs_account', ?)`
					)
					.run(batch, f.name, parsed.format, parsed.accountRef, JSON.stringify(parsed))
					.lastInsertRowid
			);
			if (options.accountId) {
				rememberRef(db, parsed.accountRef, options.accountId);
				importStoredFile(db, fileId, options.accountId);
			} else if (known !== undefined) importStoredFile(db, fileId, known);
		}
		pairTransfers(db);
		transfersFromHistory(db);
	})();
	return batch;
}

/** Finish a file whose account wasn't known, and remember the account for next time. */
export function assignAccount(db: DB, fileId: number, accountId: number) {
	db.transaction(() => {
		const ref = db
			.prepare(`SELECT account_ref FROM import_files WHERE id = ? AND status = 'needs_account'`)
			.pluck()
			.get(fileId) as string | null | undefined;
		if (ref === undefined) return;
		rememberRef(db, ref, accountId);
		importStoredFile(db, fileId, accountId);
		pairTransfers(db);
		transfersFromHistory(db);
	})();
}

function rememberRef(db: DB, ref: string | null, accountId: number) {
	if (ref)
		db.prepare(
			`INSERT INTO account_file_refs (ref, account_id) VALUES (?, ?)
			 ON CONFLICT(ref) DO UPDATE SET account_id = excluded.account_id`
		).run(ref, accountId);
}

/**
 * Bring in rows fetched from a bank connection (SimpleFIN) for one linked account, as if
 * they were a downloaded file: recorded in the upload's batch, so the Inbox reports them
 * the same way. Call `finishBatch` once every account is in.
 */
export function importFetched(
	db: DB,
	batch: string,
	label: string,
	parsed: ParsedBankFile,
	accountId: number
) {
	const fileId = Number(
		db
			.prepare(
				`INSERT INTO import_files (batch, filename, format, account_ref, status, parsed)
				 VALUES (?, ?, ?, ?, 'needs_account', ?)`
			)
			.run(batch, label, parsed.format, parsed.accountRef, JSON.stringify(parsed)).lastInsertRowid
	);
	importStoredFile(db, fileId, accountId);
}

/** After every file or fetched account in a batch: transfers between them. */
export function finishBatch(db: DB) {
	pairTransfers(db);
	transfersFromHistory(db);
}

function importStoredFile(db: DB, fileId: number, accountId: number) {
	const parsed = JSON.parse(
		db.prepare('SELECT parsed FROM import_files WHERE id = ?').pluck().get(fileId) as string
	) as ParsedBankFile;
	const r = importParsed(db, parsed, accountId);
	if (r.balance)
		recordBankBalance(
			db,
			accountId,
			r.balance.asOf,
			r.balance.bank,
			!r.balance.ok && !!parsed.balance?.signUncertain
		);
	db.prepare(
		`UPDATE import_files SET status = 'imported', parsed = NULL, account_id = ?,
		   added = ?, matched = ?, skipped = ?,
		   bank_balance = ?, tanuki_balance = ?, balance_as_of = ?, balance_ok = ?
		 WHERE id = ?`
	).run(
		accountId,
		r.added,
		r.matched,
		r.skipped,
		r.balance?.bank ?? null,
		r.balance?.tanuki ?? null,
		r.balance?.asOf ?? null,
		r.balance ? (r.balance.ok ? 1 : 0) : null,
		fileId
	);
}

/**
 * What a new bank row is, from its account alone. On a split account or a pot your share
 * is filled in (D2, D4); money arriving on a split account or pot from outside your accounts is
 * the partner's payment or contribution (D3, D4). Anything else is ordinary spending or
 * income.
 */
export function kindFor(account: AccountRow, amount: number) {
	if (amount > 0 && account.partner_id && account.role)
		return {
			kind: account.role === 'split' ? 'partner_payment' : 'partner_contribution',
			personId: account.partner_id as string | null,
			partnerShare: 0
		};
	return {
		kind: 'regular',
		personId: null,
		partnerShare: account.role ? splitShare(amount, account.partner_share_pct ?? 50).partner : 0
	};
}

export interface AccountRow {
	id: number;
	on_budget: number;
	role: 'split' | 'pot' | null;
	partner_id: string | null;
	partner_share_pct: number | null;
}

export interface ImportResult {
	added: number;
	matched: number;
	skipped: number;
	balance: { bank: number; tanuki: number; asOf: string; ok: boolean } | null;
}

/** Import parsed rows into one account. Exported for tests. */
export function importParsed(db: DB, file: ParsedBankFile, accountId: number): ImportResult {
	const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as AccountRow;
	const suggester = new PayeeSuggester(db);
	const result: ImportResult = { added: 0, matched: 0, skipped: 0, balance: null };
	/** Where these rows came from: a bank connection, or a downloaded file. */
	const source = file.format === 'simplefin' ? 'simplefin' : 'file';
	const isSynced = (ref: string | null) => !!ref && ref.startsWith('sfin:');
	const thisFile = new Set<number>();
	const days = (col: string) => `ABS(julianday(${col}) - julianday(?))`;

	const byRef = db.prepare(
		'SELECT id, cleared FROM transactions WHERE account_id = ? AND bank_ref = ?'
	);
	const clear = db.prepare(`UPDATE transactions SET cleared = 'cleared' WHERE id = ?`);
	const existingMatch = db.prepare(
		`SELECT id, payee, kind FROM transactions
		 WHERE account_id = ? AND amount = ? AND bank_ref IS NULL
		   AND source NOT IN ('file', 'simplefin')
		   AND kind NOT IN ('adjustment', 'opening')
		   AND ${days('date')} <= ${MATCH_DAYS}
		 ORDER BY ${days('date')}, id LIMIT 1`
	);
	const link = db.prepare(
		`UPDATE transactions SET bank_ref = ?, bank_payee = ?,
		   cleared = CASE WHEN ? = 1 AND cleared = 'uncleared' THEN 'cleared' ELSE cleared END
		 WHERE id = ?`
	);
	const fileRefs = new Set(file.rows.map((r) => r.ref));
	const relinked = new Set<number>();
	const sameKindNearby = db.prepare(
		`SELECT id, bank_ref, cleared FROM transactions
		 WHERE account_id = ? AND amount = ? AND bank_ref LIKE ? AND ${days('date')} <= ${MATCH_DAYS}
		 ORDER BY ${days('date')}, id`
	);
	const relink = db.prepare('UPDATE transactions SET bank_ref = ? WHERE id = ?');
	const nearDuplicate = db.prepare(
		`SELECT id, bank_ref FROM transactions
		 WHERE account_id = ? AND amount = ? AND ${days('date')} <= ${DUPLICATE_DAYS}
		 ORDER BY ${days('date')}, id`
	);
	const insert = db.prepare(
		`INSERT INTO transactions (account_id, date, payee, memo, amount, cleared, kind, person_id,
		   partner_share, source, bank_ref, bank_payee, approved, review, duplicate_of)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
	);
	const insertLine = db.prepare(
		'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
	);
	const refKind = (ref: string | null) => (ref ? ref.slice(0, ref.indexOf(':')) : null);
	// The same transaction already brought in the other way: from a file when this is
	// SimpleFIN, or from SimpleFIN when this is a file.
	const otherWay = db.prepare(
		`SELECT id, bank_ref, cleared FROM transactions
		 WHERE account_id = ? AND amount = ? AND bank_ref IS NOT NULL AND ${days('date')} <= ${MATCH_DAYS}
		 ORDER BY ${days('date')}, id`
	);

	// A scheduled transaction entered on its date: the bank's row can come a few days either
	// side, and for a bill that varies (a paycheque, a phone bill) with a different amount,
	// as long as the payee is the same. Then the bank's amount is the one kept.
	const scheduledNearby = db.prepare(
		`SELECT id, payee, kind, amount FROM transactions
		 WHERE account_id = ? AND source = 'scheduled' AND bank_ref IS NULL
		   AND amount * ? > 0 AND ${days('date')} <= ${SCHEDULED_MATCH_DAYS}
		 ORDER BY ${days('date')}, id`
	);
	const takeAmount = db.prepare(
		'UPDATE transactions SET amount = ?, partner_share = ? WHERE id = ?'
	);
	const lineAmount = db.prepare('UPDATE transaction_lines SET amount = ? WHERE transaction_id = ?');
	const lineCount = db
		.prepare('SELECT COUNT(*) FROM transaction_lines WHERE transaction_id = ?')
		.pluck();
	function scheduledMatch(row: { amount: number; date: string; payee: string }, s: PayeeSuggester) {
		const named = s.suggest(row.payee, row.amount).payee.trim().toLowerCase();
		const found = (
			scheduledNearby.all(accountId, row.amount, row.date, row.date) as {
				id: number;
				payee: string;
				kind: string;
				amount: number;
			}[]
		).find(
			(t) =>
				t.amount === row.amount ||
				(t.payee.trim().toLowerCase() === named &&
					Math.abs(t.amount - row.amount) <= Math.abs(t.amount) * SCHEDULED_AMOUNT_SLACK)
		);
		if (!found) return undefined;
		if (found.amount !== row.amount) {
			const share = account.role
				? splitShare(row.amount, account.partner_share_pct ?? 50).partner
				: 0;
			takeAmount.run(row.amount, share, found.id);
			if (lineCount.get(found.id) === 1) lineAmount.run(row.amount - share, found.id);
		}
		return found;
	}

	// Oldest first, so names learned from earlier rows apply to later ones.
	const rows = [...file.rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
	for (const row of rows) {
		const existing = byRef.get(accountId, row.ref) as { id: number; cleared: string } | undefined;
		if (existing) {
			if (!row.pending && existing.cleared === 'uncleared') clear.run(existing.id);
			result.skipped++;
			continue;
		}

		// Some banks (RBC) give the same transactions new IDs in each download. A row with
		// an unknown ID is the earlier one renumbered when that has the same amount, a date
		// close by, and an ID of the same kind that this file no longer lists.
		const renumbered = (
			sameKindNearby.all(accountId, row.amount, `${refKind(row.ref)}:%`, row.date, row.date) as {
				id: number;
				bank_ref: string;
				cleared: string;
			}[]
		).find(
			(t) =>
				!fileRefs.has(t.bank_ref) &&
				!relinked.has(t.id) &&
				// SimpleFIN's IDs don't change, except a pending row's once it posts, or all
				// of them when the bank was connected again.
				(!isSynced(row.ref) || t.cleared === 'uncleared' || !!file.newIds)
		);
		if (renumbered) {
			relinked.add(renumbered.id);
			relink.run(row.ref, renumbered.id);
			if (!row.pending && renumbered.cleared === 'uncleared') clear.run(renumbered.id);
			result.skipped++;
			continue;
		}

		const seenOtherWay = (
			otherWay.all(accountId, row.amount, row.date, row.date) as {
				id: number;
				bank_ref: string;
				cleared: string;
			}[]
		).find(
			(t) =>
				isSynced(t.bank_ref) !== isSynced(row.ref) &&
				!fileRefs.has(t.bank_ref) &&
				!relinked.has(t.id) &&
				!thisFile.has(t.id)
		);
		if (seenOtherWay) {
			relinked.add(seenOtherWay.id);
			// SimpleFIN's ID is kept: it's stable, and it's what the next fetch will look for.
			if (isSynced(row.ref)) relink.run(row.ref, seenOtherWay.id);
			if (!row.pending && seenOtherWay.cleared === 'uncleared') clear.run(seenOtherWay.id);
			result.skipped++;
			continue;
		}

		const match =
			(existingMatch.get(accountId, row.amount, row.date, row.date) as
				{ id: number; payee: string; kind: string } | undefined) ?? scheduledMatch(row, suggester);
		if (match) {
			link.run(row.ref, row.payee, row.pending ? 0 : 1, match.id);
			if (match.kind === 'regular' && match.payee) suggester.learn(row.payee, match.payee, false);
			result.matched++;
			continue;
		}

		// Same amount nearby, but from a different kind of file (or from elsewhere and too
		// far apart to link automatically): a person decides.
		const near = (
			nearDuplicate.all(accountId, row.amount, row.date, row.date) as {
				id: number;
				bank_ref: string | null;
			}[]
		).find((t) => !thisFile.has(t.id) && refKind(t.bank_ref) !== refKind(row.ref));

		const { kind, personId, partnerShare } = kindFor(account, row.amount);
		let s = suggester.suggest(row.payee, row.amount);
		if (kind !== 'regular') s = { ...s, categoryId: null, confident: true };
		const review = near ? 'possible_duplicate' : s.confident ? null : 'new_payee';

		const id = Number(
			insert.run(
				accountId,
				row.date,
				s.payee,
				row.memo,
				row.amount,
				row.pending ? 'uncleared' : 'cleared',
				kind,
				personId,
				partnerShare,
				source,
				row.ref,
				row.payee,
				review,
				near?.id ?? null
			).lastInsertRowid
		);
		if (kind === 'regular' && account.on_budget)
			insertLine.run(id, s.categoryId, row.amount - partnerShare);
		// A payee rule can also tag what it matches (found as the suggester found it).
		const rule = ruleFor(db, row.payee, null) ?? ruleFor(db, null, s.payee);
		if (rule?.tags.length) tagFromRule(db, rule.id, id);
		thisFile.add(id);
		result.added++;
	}

	// Pending rows the bank no longer lists were replaced (e.g. the final amount differs).
	if (file.rows.length) {
		const dates = file.rows.map((r) => r.date).sort();
		const refs = file.rows.map((r) => r.ref);
		const stale = db
			.prepare(
				`SELECT id FROM transactions
				 WHERE account_id = ? AND source = ? AND cleared = 'uncleared'
				   AND date BETWEEN ? AND ? AND bank_ref NOT IN (${refs.map(() => '?').join(',')})`
			)
			.pluck()
			.all(accountId, source, dates[0], dates[dates.length - 1], ...refs) as number[];
		for (const id of stale) removeTransaction(db, id);
	}

	if (file.balance) {
		const tanuki = db
			.prepare(
				'SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account_id = ? AND date <= ?'
			)
			.pluck()
			.get(accountId, file.balance.asOf) as number;
		const ok = balanceAgrees(file.balance, tanuki);
		const bank = ok && file.balance.amount !== tanuki ? -file.balance.amount : file.balance.amount;
		result.balance = { bank, tanuki, asOf: file.balance.asOf, ok };
	}
	return result;
}

/** Delete a transaction and unhook anything pointing at it. */
export function removeTransaction(db: DB, id: number) {
	db.prepare('UPDATE transactions SET transfer_peer_id = NULL WHERE transfer_peer_id = ?').run(id);
	db.prepare('UPDATE transactions SET duplicate_of = NULL WHERE duplicate_of = ?').run(id);
	db.prepare('DELETE FROM transaction_lines WHERE transaction_id = ?').run(id);
	db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
}

/**
 * New, unapproved rows that mirror each other in two of your accounts (−$4,000 here,
 * +$4,000 there, a few days apart) are one transfer. Closest dates pair first.
 */
export function pairTransfers(db: DB) {
	const candidates = db
		.prepare(
			`SELECT t.id, t.account_id, t.date, t.amount, a.on_budget, a.name AS account_name
			 FROM transactions t JOIN accounts a ON a.id = t.account_id
			 WHERE t.approved = 0 AND t.source IN ('file', 'simplefin') AND t.transfer_peer_id IS NULL
			   AND t.kind IN ('regular', 'partner_payment', 'partner_contribution')
			 ORDER BY t.date, t.id`
		)
		.all() as {
		id: number;
		account_id: number;
		date: string;
		amount: number;
		on_budget: number;
		account_name: string;
	}[];
	const used = new Set<number>();
	const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
	for (const x of candidates) {
		if (used.has(x.id)) continue;
		let best: (typeof candidates)[number] | null = null;
		for (const y of candidates) {
			if (used.has(y.id) || y.id === x.id || y.account_id === x.account_id) continue;
			if (y.amount !== -x.amount || dayDiff(x.date, y.date) > TRANSFER_DAYS) continue;
			if (!best || dayDiff(x.date, y.date) < dayDiff(x.date, best.date)) best = y;
		}
		if (!best) continue;
		used.add(x.id).add(best.id);
		linkAsTransfer(db, x.id, best.id);
	}
}

/** Past rows with the same description that must agree before it counts as a transfer. */
const TRANSFER_HISTORY = 10;
const TRANSFER_AGREEMENT = 0.8;

/**
 * New rows whose bank description has, in that account, almost always been a transfer to
 * one particular account (at least 80% of the last 10 such rows, going the same way)
 * become transfers to it: joined to a matching row already there, approved or not, or
 * with that side added (its own download will link to it later).
 */
export function transfersFromHistory(db: DB) {
	const fresh = db
		.prepare(
			`SELECT id, account_id, date, amount, bank_payee FROM transactions
			 WHERE approved = 0 AND source IN ('file', 'simplefin') AND transfer_peer_id IS NULL
			   AND kind IN ('regular', 'partner_payment', 'partner_contribution')
			   AND bank_payee IS NOT NULL
			 ORDER BY date, id`
		)
		.all() as {
		id: number;
		account_id: number;
		date: string;
		amount: number;
		bank_payee: string;
	}[];
	if (!fresh.length) return;
	const past = db.prepare(
		`SELECT t.bank_payee, t.kind, peer.account_id AS peer_account FROM transactions t
		 LEFT JOIN transactions peer ON peer.id = t.transfer_peer_id
		 WHERE t.account_id = ? AND t.approved = 1 AND t.bank_payee IS NOT NULL
		   AND (t.amount < 0) = ? AND t.id <> ?
		 ORDER BY t.date DESC, t.id DESC`
	);
	const findPeer = db.prepare(
		`SELECT id FROM transactions
		 WHERE account_id = ? AND amount = ? AND transfer_peer_id IS NULL AND kind <> 'transfer'
		   AND ABS(julianday(date) - julianday(?)) <= ${TRANSFER_DAYS}
		 ORDER BY ABS(julianday(date) - julianday(?)), approved, id LIMIT 1`
	);
	const addPeer = db.prepare(
		`INSERT INTO transactions (account_id, date, amount, cleared, kind, source, approved)
		 VALUES (?, ?, ?, 'uncleared', 'regular', 'manual', 1)`
	);
	const stillFree = db.prepare(
		`SELECT 1 FROM transactions WHERE id = ? AND transfer_peer_id IS NULL AND kind <> 'transfer'`
	);
	for (const x of fresh) {
		if (!stillFree.get(x.id)) continue;
		const same = (
			past.all(x.account_id, x.amount < 0 ? 1 : 0, x.id) as {
				bank_payee: string;
				kind: string;
				peer_account: number | null;
			}[]
		)
			.filter((r) => sameDescription(r.bank_payee, x.bank_payee))
			.slice(0, TRANSFER_HISTORY);
		if (!same.length) continue;
		const counts = new Map<number, number>();
		for (const r of same)
			if (r.kind === 'transfer' && r.peer_account !== null)
				counts.set(r.peer_account, (counts.get(r.peer_account) ?? 0) + 1);
		const [to, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
		if (to === null || to === x.account_id || n / same.length < TRANSFER_AGREEMENT) continue;
		const peer =
			(findPeer.pluck().get(to, -x.amount, x.date, x.date) as number | undefined) ??
			Number(addPeer.run(to, x.date, -x.amount).lastInsertRowid);
		linkAsTransfer(db, x.id, peer);
	}
}

/**
 * Make two transactions the two sides of one transfer. Between two budget accounts a
 * transfer has no category. From a budget account into a tracking account (a loan, say)
 * it's spending, so the budget side keeps one line (its category, if it had one).
 */
export function linkAsTransfer(db: DB, aId: number, bId: number) {
	const side = db.prepare(
		`SELECT t.id, t.amount, a.on_budget, a.name AS account_name,
		        (SELECT category_id FROM transaction_lines l WHERE l.transaction_id = t.id
		         ORDER BY l.id LIMIT 1) AS category_id
		 FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.id = ?`
	);
	const a = side.get(aId) as Side;
	const b = side.get(bId) as Side;
	const setTransfer = db.prepare(
		`UPDATE transactions SET kind = 'transfer', transfer_peer_id = ?, person_id = NULL,
		   partner_share = 0, payee = ?, review = NULL, duplicate_of = NULL WHERE id = ?`
	);
	const dropLines = db.prepare('DELETE FROM transaction_lines WHERE transaction_id = ?');
	const addLine = db.prepare(
		'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
	);
	for (const [me, other] of [
		[a, b],
		[b, a]
	]) {
		setTransfer.run(other.id, `Transfer: ${other.account_name}`, me.id);
		dropLines.run(me.id);
		if (me.on_budget && !other.on_budget) addLine.run(me.id, me.category_id, me.amount);
	}
}

interface Side {
	id: number;
	amount: number;
	on_budget: number;
	account_name: string;
	category_id: number | null;
}
