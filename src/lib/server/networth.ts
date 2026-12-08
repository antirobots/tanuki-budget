/**
 * Net worth (DESIGN.md D10, D11), worked out live from the accounts.
 *
 * - Every account's balance on the date counts, in its group (by default by kind: cash,
 *   investments, debts). Credit cards and loans count as debts; what a partner owes you on
 *   a split account counts as an asset beside the card (D3).
 * - The headline is everything. A second total leaves out accounts marked for it (e.g. a
 *   locked-in retirement account); its name is a setting.
 * - A group can have your share beside it (home equity at 50%, D11).
 * - Accounts without bank downloads (investments, a home's value) get their balance by
 *   hand; between updates the last one stands.
 * - Before Tanuki took over, history comes from an import (e.g. a spreadsheet of
 *   snapshots); the chart uses it up to its last date and live figures after.
 */
import type { Cents } from '../money.ts';
import type { DB } from './db/index.ts';
import { partnerBalance } from './ledger.ts';

export class NetWorthProblem extends Error {}

const DEFAULT_GROUP: Record<string, number> = {
	cash: 1,
	investment: 2,
	tracking: 2,
	credit: 4,
	loan: 4
};
const DEFAULT_LEAVE_OUT_LABEL = 'Without locked-in savings';

export interface NetWorthLine {
	accountId: number | null;
	name: string;
	amount: Cents;
	leaveOut: boolean;
	/** No bank downloads: you enter its balance (investments, a home's value). */
	byHand: boolean;
	/** For an account updated by hand: when it was last updated. */
	updatedOn: string | null;
}

export interface NetWorthGroup {
	id: number;
	name: string;
	sharePct: number | null;
	total: Cents;
	lines: NetWorthLine[];
}

export interface NetWorth {
	date: string;
	total: Cents;
	/** The second total, leaving out the accounts marked for it. */
	withoutLeftOut: Cents;
	leaveOutLabel: string;
	groups: NetWorthGroup[];
}

interface AccountRow {
	id: number;
	name: string;
	kind: string;
	on_budget: number;
	closed: number;
	role: string | null;
	partner_id: string | null;
	partner_name: string | null;
	net_worth_group_id: number | null;
	net_worth_leave_out: number;
	has_schedule: number;
}

function accountRows(db: DB): AccountRow[] {
	return db
		.prepare(
			`SELECT a.id, a.name, a.kind, a.on_budget, a.closed, a.role, a.partner_id,
			        p.name AS partner_name, a.net_worth_group_id, a.net_worth_leave_out,
			        EXISTS (SELECT 1 FROM loans l WHERE l.account_id = a.id) AS has_schedule
			 FROM accounts a LEFT JOIN people p ON p.id = a.partner_id
			 ORDER BY a.name`
		)
		.all() as AccountRow[];
}

export const groupOf = (a: { kind: string; net_worth_group_id: number | null }) =>
	a.net_worth_group_id ?? DEFAULT_GROUP[a.kind] ?? 2;

/** Kept up by hand: not a budget account, and not a loan with a payment schedule. */
const byHand = (a: AccountRow) => !a.on_budget && !a.has_schedule;

export function leaveOutLabel(db: DB): string {
	return (
		(db
			.prepare(`SELECT value FROM settings WHERE key = 'net_worth_leave_out_label'`)
			.pluck()
			.get() as string | undefined) ?? DEFAULT_LEAVE_OUT_LABEL
	);
}

/** Net worth as of the end of `date`, from the accounts. */
export function netWorthOn(db: DB, date: string): NetWorth {
	const balances = new Map(
		(
			db
				.prepare(
					'SELECT account_id AS id, SUM(amount) AS balance FROM transactions WHERE date <= ? GROUP BY account_id'
				)
				.all(date) as { id: number; balance: number }[]
		).map((r) => [r.id, r.balance])
	);
	const updated = new Map(
		(
			db
				.prepare(
					`SELECT account_id AS id, MAX(date) AS date FROM transactions
					 WHERE date <= ? AND kind IN ('adjustment', 'opening') GROUP BY account_id`
				)
				.all(date) as { id: number; date: string }[]
		).map((r) => [r.id, r.date])
	);
	const groups = new Map<number, NetWorthGroup>(
		(
			db.prepare('SELECT id, name, share_pct FROM net_worth_groups ORDER BY sort, id').all() as {
				id: number;
				name: string;
				share_pct: number | null;
			}[]
		).map((g) => [g.id, { id: g.id, name: g.name, sharePct: g.share_pct, total: 0, lines: [] }])
	);
	const add = (groupId: number, line: NetWorthLine) => {
		const g = groups.get(groupId) ?? groups.values().next().value!;
		g.lines.push(line);
		g.total += line.amount;
	};
	for (const a of accountRows(db)) {
		const amount = balances.get(a.id) ?? 0;
		// A closed account with nothing left in it doesn't need a line.
		if (!(a.closed && amount === 0))
			add(groupOf(a), {
				accountId: a.id,
				name: a.name,
				amount,
				leaveOut: a.net_worth_leave_out === 1,
				byHand: byHand(a),
				updatedOn: byHand(a) ? (updated.get(a.id) ?? null) : null
			});
		if (a.role === 'split' && a.partner_id) {
			const owed = partnerBalance(db, a.partner_id, date);
			if (owed)
				add(groupOf(a), {
					accountId: null,
					name: owed > 0 ? `${a.partner_name} owes you` : `You owe ${a.partner_name}`,
					amount: owed,
					leaveOut: false,
					byHand: false,
					updatedOn: null
				});
		}
	}
	const list = [...groups.values()];
	const lines = list.flatMap((g) => g.lines);
	return {
		date,
		total: lines.reduce((s, l) => s + l.amount, 0),
		withoutLeftOut: lines.filter((l) => !l.leaveOut).reduce((s, l) => s + l.amount, 0),
		leaveOutLabel: leaveOutLabel(db),
		groups: list
	};
}

export interface NetWorthPoint {
	date: string;
	total: Cents;
	withoutLeftOut: Cents;
	/** From imported history (true) or worked out from Tanuki's accounts. */
	imported: boolean;
	/** Each group's total, by group name (for the chart's group lines). */
	groups: Record<string, Cents>;
}

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Recent days get a point each, so a 1- or 3-month chart has a shape. */
export const DAILY_DAYS = 92;

/**
 * The 15th and last day of every month from `from` up to `to`, then `to` itself; and every
 * day of the last DAILY_DAYS.
 */
export function chartDates(from: string, to: string): string[] {
	const daily = new Set<string>();
	const start = Date.parse(`${to}T00:00:00Z`) - (DAILY_DAYS - 1) * DAY;
	for (let t = start; t < Date.parse(`${to}T00:00:00Z`); t += DAY)
		if (iso(t) >= from) daily.add(iso(t));
	return [...new Set([...twiceMonthly(from, to), ...daily])].sort();
}

function twiceMonthly(from: string, to: string): string[] {
	const out: string[] = [];
	let [y, m] = from.split('-').map(Number);
	for (;;) {
		const mid = `${y}-${String(m).padStart(2, '0')}-15`;
		const end = iso(Date.UTC(y, m, 1) - DAY);
		for (const d of [mid, end]) if (d >= from && d < to) out.push(d);
		if (end >= to) break;
		m === 12 ? ((y += 1), (m = 1)) : (m += 1);
	}
	out.push(to);
	return out;
}

/** The chart: imported history up to its last date, then live figures. */
export function netWorthHistory(db: DB, today: string): NetWorthPoint[] {
	const imported = db
		.prepare(
			`SELECT date, SUM(amount) AS total, SUM(CASE WHEN leave_out = 1 THEN 0 ELSE amount END) AS kept
			 FROM net_worth_history GROUP BY date ORDER BY date`
		)
		.all() as { date: string; total: number; kept: number }[];
	const byGroup = new Map<string, Record<string, Cents>>();
	for (const r of db
		.prepare(
			'SELECT date, group_name AS name, SUM(amount) AS amount FROM net_worth_history GROUP BY date, group_name'
		)
		.all() as { date: string; name: string; amount: number }[]) {
		const g = byGroup.get(r.date) ?? {};
		g[r.name] = r.amount;
		byGroup.set(r.date, g);
	}
	const points: NetWorthPoint[] = imported.map((r) => ({
		date: r.date,
		total: r.total,
		withoutLeftOut: r.kept,
		imported: true,
		groups: byGroup.get(r.date) ?? {}
	}));
	const after = imported.at(-1)?.date;
	const first =
		after ??
		(db.prepare('SELECT MIN(date) FROM transactions').pluck().get() as string | null) ??
		today;
	for (const d of chartDates(first, today)) {
		if (after && d <= after) continue;
		const n = netWorthOn(db, d);
		points.push({
			date: d,
			total: n.total,
			withoutLeftOut: n.withoutLeftOut,
			imported: false,
			groups: Object.fromEntries(
				n.groups.filter((g) => g.lines.length).map((g) => [g.name, g.total])
			)
		});
	}
	return points;
}

/** Set an account's balance by hand (an investment, a home's value) as of a date. */
export function updateBalance(db: DB, accountId: number, date: string, balance: Cents) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new NetWorthProblem('Pick the date.');
	const a = db.prepare('SELECT on_budget FROM accounts WHERE id = ?').get(accountId) as
		{ on_budget: number } | undefined;
	if (!a) throw new NetWorthProblem('No such account.');
	if (a.on_budget)
		throw new NetWorthProblem("A budget account's balance comes from its transactions.");
	const now = db
		.prepare('SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account_id = ? AND date <= ?')
		.pluck()
		.get(accountId, date) as number;
	if (balance === now) return;
	db.prepare(
		`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source, approved)
		 VALUES (?, ?, 'Balance update', ?, 'reconciled', 'adjustment', 'manual', 1)`
	).run(accountId, date, balance - now);
}

/** Put an account in a group, and say whether the second total leaves it out. */
export function arrangeAccount(db: DB, accountId: number, groupId: number, leaveOut: boolean) {
	if (!db.prepare('SELECT 1 FROM net_worth_groups WHERE id = ?').get(groupId))
		throw new NetWorthProblem('No such group.');
	db.prepare(
		'UPDATE accounts SET net_worth_group_id = ?, net_worth_leave_out = ? WHERE id = ?'
	).run(groupId, leaveOut ? 1 : 0, accountId);
}

export function saveGroup(db: DB, groupId: number, name: string, sharePct: number | null) {
	const n = name.trim();
	if (!n) throw new NetWorthProblem('Give the group a name.');
	if (sharePct !== null && !(sharePct >= 0 && sharePct <= 100))
		throw new NetWorthProblem('A share is from 0 to 100%.');
	if (db.prepare('SELECT 1 FROM net_worth_groups WHERE name = ? AND id <> ?').get(n, groupId))
		throw new NetWorthProblem(`There's already a group called “${n}”.`);
	db.prepare('UPDATE net_worth_groups SET name = ?, share_pct = ? WHERE id = ?').run(
		n,
		sharePct,
		groupId
	);
}

export function addGroup(db: DB, name: string): number {
	const n = name.trim();
	if (!n) throw new NetWorthProblem('Give the group a name.');
	if (db.prepare('SELECT 1 FROM net_worth_groups WHERE name = ?').get(n))
		throw new NetWorthProblem(`There's already a group called “${n}”.`);
	const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 FROM net_worth_groups').pluck().get();
	return Number(
		db.prepare('INSERT INTO net_worth_groups (name, sort) VALUES (?, ?)').run(n, sort)
			.lastInsertRowid
	);
}

/** Move a group up (-1) or down (+1). */
export function moveGroup(db: DB, groupId: number, step: -1 | 1) {
	const ids = db
		.prepare('SELECT id FROM net_worth_groups ORDER BY sort, id')
		.pluck()
		.all() as number[];
	const i = ids.indexOf(groupId);
	const j = i + step;
	if (i < 0 || j < 0 || j >= ids.length) return;
	[ids[i], ids[j]] = [ids[j], ids[i]];
	const set = db.prepare('UPDATE net_worth_groups SET sort = ? WHERE id = ?');
	ids.forEach((id, n) => set.run(n + 1, id));
}

export function setLeaveOutLabel(db: DB, label: string) {
	const l = label.trim();
	if (!l) throw new NetWorthProblem('Give the second total a name.');
	db.prepare(
		`INSERT INTO settings (key, value) VALUES ('net_worth_leave_out_label', ?)
		 ON CONFLICT (key) DO UPDATE SET value = excluded.value`
	).run(l);
}

export interface HistoryLine {
	line: string;
	group: string;
	amount: Cents;
	leaveOut: boolean;
}

/** Import history (replacing what was there for those dates). */
export function importHistory(db: DB, snapshots: { date: string; lines: HistoryLine[] }[]) {
	db.transaction(() => {
		const clear = db.prepare('DELETE FROM net_worth_history WHERE date = ?');
		const insert = db.prepare(
			`INSERT INTO net_worth_history (date, line, group_name, amount, leave_out)
			 VALUES (?, ?, ?, ?, ?)`
		);
		for (const s of snapshots) {
			if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date)) throw new NetWorthProblem(`Bad date ${s.date}`);
			clear.run(s.date);
			for (const l of s.lines)
				if (l.amount) insert.run(s.date, l.line, l.group, l.amount, l.leaveOut ? 1 : 0);
		}
	})();
}

/** One account's balance on each chart date: null before Tanuki has any record of it. */
export interface AccountSeries {
	id: number;
	name: string;
	group: string;
	values: (Cents | null)[];
}

/**
 * Every account counted in net worth today, with its balance on each of `dates` (sorted), in
 * the order the groups list them. From Tanuki's own records; before the first of those, from
 * the imported history lines linked to the account (see `linkHistoryLines`).
 */
export function accountHistory(db: DB, dates: string[], today: string): AccountSeries[] {
	const rows = db.prepare(
		'SELECT date, amount FROM transactions WHERE account_id = ? AND date <= ? ORDER BY date'
	);
	const linked = db.prepare(
		`SELECT h.date, SUM(h.amount) AS amount FROM net_worth_history h
		 JOIN net_worth_history_links k ON k.line = h.line
		 WHERE k.account_id = ? GROUP BY h.date ORDER BY h.date`
	);
	const out: AccountSeries[] = [];
	for (const g of netWorthOn(db, today).groups)
		for (const line of g.lines) {
			if (line.accountId === null) continue;
			const txns = rows.all(line.accountId, today) as { date: string; amount: Cents }[];
			const old = new Map(
				(linked.all(line.accountId) as { date: string; amount: Cents }[]).map((r) => [
					r.date,
					r.amount
				])
			);
			if (!txns.length && !old.size) continue;
			const ownFrom = txns[0]?.date ?? '9999-12-31';
			const oldFrom = old.size ? [...old.keys()][0] : ownFrom;
			const oldTo = old.size ? [...old.keys()].at(-1)! : ownFrom;
			let i = 0;
			let balance = 0;
			const values = dates.map((d) => {
				while (i < txns.length && txns[i].date <= d) balance += txns[i++].amount;
				if (d >= ownFrom) return balance;
				// Imported history keeps only lines that weren't zero, so a gap means $0.
				return d >= oldFrom && d <= oldTo ? (old.get(d) ?? 0) : null;
			});
			out.push({ id: line.accountId, name: line.name, group: g.name, values });
		}
	return out;
}

/** A line of imported history, which account it's linked to, and Tanuki's guess. */
export interface HistoryLineLink {
	line: string;
	group: string;
	first: string;
	last: string;
	lastAmount: Cents;
	accountId: number | null;
	/** An open account whose balance on the line's last date was the same (or the same name). */
	guess: number | null;
}

const sameName = (a: string, b: string) =>
	a.toLowerCase().replace(/\W+/g, '') === b.toLowerCase().replace(/\W+/g, '');

/** Every imported line, newest first, with what it's linked to and a guess for those that aren't. */
export function historyLines(db: DB, today: string): HistoryLineLink[] {
	const lines = db
		.prepare(
			`SELECT h.line, MIN(h.date) AS first, MAX(h.date) AS last,
			        (SELECT group_name FROM net_worth_history WHERE line = h.line ORDER BY date DESC LIMIT 1) AS grp,
			        (SELECT amount FROM net_worth_history WHERE line = h.line ORDER BY date DESC LIMIT 1) AS lastAmount,
			        k.account_id AS accountId
			 FROM net_worth_history h LEFT JOIN net_worth_history_links k ON k.line = h.line
			 GROUP BY h.line ORDER BY last DESC, h.line`
		)
		.all() as (Omit<HistoryLineLink, 'group' | 'guess'> & { grp: string })[];
	const accounts = netWorthOn(db, today)
		.groups.flatMap((g) => g.lines)
		.filter((l) => l.accountId !== null);
	const balanceOn = db.prepare(
		'SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account_id = ? AND date <= ?'
	);
	return lines.map(({ grp, ...l }) => {
		const sameBalance = accounts.filter(
			(a) => Math.abs((balanceOn.pluck().get(a.accountId, l.last) as Cents) - l.lastAmount) <= 100
		);
		const named = accounts.filter((a) => sameName(a.name, l.line));
		const pick = sameBalance.length === 1 ? sameBalance : named.length === 1 ? named : [];
		return { ...l, group: grp, guess: pick[0]?.accountId ?? null };
	});
}

/** Link imported lines to accounts (null: not linked), replacing what was there for them. */
export function linkHistoryLines(db: DB, links: { line: string; accountId: number | null }[]) {
	db.transaction(() => {
		const known = db.prepare('SELECT 1 FROM net_worth_history WHERE line = ? LIMIT 1');
		const clear = db.prepare('DELETE FROM net_worth_history_links WHERE line = ?');
		const set = db.prepare('INSERT INTO net_worth_history_links (line, account_id) VALUES (?, ?)');
		const account = db.prepare('SELECT 1 FROM accounts WHERE id = ?');
		for (const { line, accountId } of links) {
			if (!known.get(line)) throw new NetWorthProblem(`There's no history line “${line}”.`);
			if (accountId !== null && !account.get(accountId))
				throw new NetWorthProblem("That account doesn't exist.");
			clear.run(line);
			if (accountId !== null) set.run(line, accountId);
		}
	})();
}
