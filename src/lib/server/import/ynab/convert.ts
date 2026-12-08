/**
 * Converts a YNAB export into Tanuki's model (DESIGN.md D9). Pure: no database, no files.
 *
 * It understands YNAB's documented shared-card method: each purchase is split, with the
 * partner's part transferred to a tracking account. On the way in:
 * - Each split pair becomes ONE transaction whose partner_share holds the partner's part (D2).
 * - Charges on a split account that YNAB never split are split at the account's percentage.
 * - The partner's tracking account disappears; its rows only mirror card rows and are checked.
 *   Partner balances are NOT rebuilt from history: they start at cutover (P2).
 * - Partner payments onto a split account become partner_payment transactions (D3).
 * - Partner deposits into a shared pot become partner_contribution, not income (D4).
 * - Rows dated after the export date become scheduled transactions.
 *
 * Nothing here is specific to one household: names, roles and percentages come from config.
 */
import { splitShare, type Cents } from '../../../money';
import { NameRepairer, skeleton } from './categories';
import type { PlanRow, RegisterRow } from './read';

export type AccountKind = 'cash' | 'credit' | 'loan' | 'investment' | 'tracking';

export interface AccountConfig {
	/** Name in Tanuki, if different from YNAB's. */
	name?: string;
	kind: AccountKind;
	onBudget: boolean;
	closed: boolean;
	/**
	 * split:          every transaction shared with `partner` at `partnerSharePct` (D2)
	 * pot:            joint account shared with `partner`; bills planned at your share (D4)
	 * partner_ledger: YNAB tracking account holding a partner's halves; dropped on import
	 */
	role?: 'split' | 'pot' | 'partner_ledger';
	partner?: string;
	/** Partner's percentage for split and pot accounts. Default 50. */
	partnerSharePct?: number;
}

export interface ImportConfig {
	exportDate: string;
	self: { id: string; name: string };
	partners?: { id: string; name: string }[];
	accounts: Record<string, AccountConfig>;
	ynab?: {
		/**
		 * Extra ways a split line on a split account was marked as the partner's part, besides
		 * the standard transfer to their tracking account (e.g. a mistyped payee).
		 */
		partnerHalfPayees?: string[];
		partnerHalfCategories?: string[];
	};
}

export type TxnKind =
	'regular' | 'transfer' | 'opening' | 'adjustment' | 'partner_payment' | 'partner_contribution';

export interface CategoryRef {
	group: string;
	name: string;
}

export interface LinePlan {
	category: CategoryRef | null;
	amount: Cents;
	memo: string;
}

export interface TxnPlan {
	ref: string; // 'ynab:<first row index>'
	account: string; // Tanuki account name
	date: string;
	payee: string;
	memo: string;
	amount: Cents;
	cleared: 'uncleared' | 'cleared' | 'reconciled';
	kind: TxnKind;
	personId: string | null;
	partnerShare: Cents;
	lines: LinePlan[];
	peerRef: string | null;
}

export interface ScheduledPlan {
	account: string;
	date: string;
	payee: string;
	memo: string;
	amount: Cents;
	partnerShare: Cents;
	category: CategoryRef | null;
}

export interface CategoryPlan extends CategoryRef {
	kind: 'regular' | 'ready_to_assign' | 'card_payment';
	cardAccount: string | null;
	hidden: boolean;
}

export interface GroupPlan {
	name: string;
	hidden: boolean;
}

export interface Issue {
	code: string;
	message: string;
	amount?: Cents;
	date?: string;
	ref?: string;
}

export interface AccountPlan {
	name: string;
	sourceName: string;
	kind: AccountKind;
	onBudget: boolean;
	closed: boolean;
	role: 'split' | 'pot' | null;
	partnerId: string | null;
	partnerSharePct: number | null;
}

export interface ImportPlan {
	people: { id: string; name: string; isSelf: boolean }[];
	accounts: AccountPlan[];
	groups: GroupPlan[];
	categories: CategoryPlan[];
	transactions: TxnPlan[];
	scheduled: ScheduledPlan[];
	planHistory: (PlanRow & { group: string; category: string })[];
	issues: Issue[];
	checks: {
		/** Sum of the tracking-account rows YNAB recorded (excluding starting balances). */
		ledgerMirrorTotal: Cents;
		/** What those rows should sum to, rebuilt from the split-account side. */
		ledgerFromCardSide: Cents;
		/** Every register row must be used exactly once. */
		rowsTotal: number;
		rowsUsed: number;
	};
}

export const READY_TO_ASSIGN: CategoryRef = { group: 'Inflow', name: 'Ready to Assign' };
const SPLIT_MEMO = /^Split \((\d+)\/(\d+)\)\s?/;
const TRANSFER_PREFIX = 'Transfer : ';
const DEFAULT_SHARE = 50;

export function convertYnab(
	register: RegisterRow[],
	plan: PlanRow[],
	config: ImportConfig
): ImportPlan {
	const issues: Issue[] = [];
	const used = new Set<number>();
	const use = (r: RegisterRow) => {
		if (used.has(r.index)) throw new Error(`Register row ${r.index} used twice`);
		used.add(r.index);
	};

	// ---- Accounts --------------------------------------------------------------------------
	const accountNames = new Set(register.map((r) => r.account));
	const partnerIds = new Set((config.partners ?? []).map((p) => p.id));
	for (const name of accountNames) {
		const a = config.accounts[name];
		if (!a) throw new Error(`Account "${name}" is missing from the import config`);
		if (a.role && (!a.partner || !partnerIds.has(a.partner))) {
			throw new Error(`Account "${name}" has role ${a.role} but no known partner`);
		}
	}
	const acct = (sourceName: string) => config.accounts[sourceName];
	const tanukiName = (sourceName: string) => acct(sourceName).name ?? sourceName;
	const isLedger = (sourceName: string | null) =>
		!!sourceName && acct(sourceName)?.role === 'partner_ledger';

	// ---- Category names (repair damaged emoji) ---------------------------------------------
	const groupNames = new NameRepairer();
	const catNames = new NameRepairer();
	for (const r of [...plan, ...register]) {
		groupNames.add(r.group);
		catNames.add(r.category);
	}
	const repairedNotes = new Set<string>();
	const fixName = (repairer: NameRepairer, n: string) => {
		const { name, repaired } = repairer.repair(n);
		if (repaired && !repairedNotes.has(n)) {
			repairedNotes.add(n);
			issues.push({ code: 'name_repaired', message: `Damaged name "${n}" read as "${name}"` });
		}
		return name;
	};
	const categoryOf = (r: { group: string; category: string }): CategoryRef | null => {
		if (!r.category) return null;
		if (r.category === 'Ready to Assign') return READY_TO_ASSIGN;
		return { group: fixName(groupNames, r.group), name: fixName(catNames, r.category) };
	};
	const halfPayees = new Set(config.ynab?.partnerHalfPayees ?? []);
	const halfCategories = new Set((config.ynab?.partnerHalfCategories ?? []).map(skeleton));
	const isHalfCategory = (c: CategoryRef | null) => !!c && halfCategories.has(skeleton(c.name));

	// ---- Group register rows into YNAB transactions (split lines stay together) -------------
	const ynabTxns: RegisterRow[][] = [];
	for (let i = 0; i < register.length;) {
		const m = SPLIT_MEMO.exec(register[i].memo);
		if (m && m[1] === '1') {
			const n = Number(m[2]);
			const group = register.slice(i, i + n);
			const ok =
				group.length === n &&
				group.every(
					(r, k) =>
						r.account === group[0].account &&
						r.date === group[0].date &&
						SPLIT_MEMO.exec(r.memo)?.[1] === String(k + 1)
				);
			if (!ok) throw new Error(`Malformed split starting at register row ${i}`);
			ynabTxns.push(group);
			i += n;
		} else {
			ynabTxns.push([register[i]]);
			i += 1;
		}
	}

	const transactions: TxnPlan[] = [];
	const scheduled: ScheduledPlan[] = [];
	let ledgerMirrorTotal = 0;
	let ledgerFromCardSide = 0;

	const cleared = (s: string): TxnPlan['cleared'] => {
		const v = s.toLowerCase();
		if (v === 'reconciled' || v === 'cleared' || v === 'uncleared') return v;
		throw new Error(`Unknown cleared status ${s}`);
	};
	const lineMemo = (memo: string) => memo.replace(SPLIT_MEMO, '').trim();
	const transferTarget = (payee: string) =>
		payee.startsWith(TRANSFER_PREFIX) && accountNames.has(payee.slice(TRANSFER_PREFIX.length))
			? payee.slice(TRANSFER_PREFIX.length)
			: null;
	const isFuture = (date: string) => date > config.exportDate;

	for (const rows of ynabTxns) {
		const first = rows[0];
		const a = acct(first.account);
		const amount = rows.reduce((s, r) => s + r.amount, 0);
		const ref = `ynab:${first.index}`;

		// A partner's tracking account: its rows mirror split-account rows; check, don't import.
		if (a.role === 'partner_ledger') {
			rows.forEach(use);
			if (first.payee !== 'Starting Balance' && !isFuture(first.date)) {
				if (!transferTarget(first.payee)) {
					issues.push({
						code: 'ledger_row_unexpected',
						message: `Unexpected row in ${first.account}: ${first.payee}`,
						amount,
						date: first.date,
						ref
					});
				}
				ledgerMirrorTotal += amount;
			}
			continue;
		}

		const isSplit = a.role === 'split';
		const pct = a.partnerSharePct ?? DEFAULT_SHARE;
		const isPartnerPart = (r: RegisterRow) =>
			isSplit &&
			(isLedger(transferTarget(r.payee)) ||
				halfPayees.has(r.payee) ||
				isHalfCategory(categoryOf(r)));

		// --- Split transactions
		if (rows.length > 1) {
			rows.forEach(use);
			let partnerShare = 0;
			const lines: LinePlan[] = [];
			for (const r of rows) {
				if (isPartnerPart(r)) {
					partnerShare += r.amount;
					if (isLedger(transferTarget(r.payee)) && !isFuture(r.date)) {
						ledgerFromCardSide -= r.amount;
					}
				} else {
					if (transferTarget(r.payee)) {
						issues.push({
							code: 'split_transfer_line',
							message: `Part of a split was also a transfer to ${transferTarget(r.payee)}; kept its category, the other side is left unpaired`,
							amount: r.amount,
							date: r.date,
							ref
						});
					}
					lines.push({ category: categoryOf(r), amount: r.amount, memo: lineMemo(r.memo) });
				}
			}
			const payee = rows.find((r) => !isPartnerPart(r))?.payee ?? first.payee;
			if (isFuture(first.date)) {
				scheduled.push({
					account: tanukiName(first.account),
					date: first.date,
					payee,
					memo: lineMemo(first.memo),
					amount,
					partnerShare,
					category: lines[0]?.category ?? null
				});
				continue;
			}
			transactions.push({
				ref,
				account: tanukiName(first.account),
				date: first.date,
				payee,
				memo: '',
				amount,
				cleared: cleared(first.cleared),
				kind: 'regular',
				personId: null,
				partnerShare,
				lines,
				peerRef: null
			});
			continue;
		}

		// --- Single-row transactions
		const r = first;
		use(r);
		const category = categoryOf(r);
		if (isFuture(r.date)) {
			scheduled.push({
				account: tanukiName(r.account),
				date: r.date,
				payee: r.payee,
				memo: r.memo,
				amount,
				partnerShare: 0,
				category
			});
			continue;
		}
		const base: TxnPlan = {
			ref,
			account: tanukiName(r.account),
			date: r.date,
			payee: r.payee,
			memo: r.memo,
			amount,
			cleared: cleared(r.cleared),
			kind: 'regular',
			personId: null,
			partnerShare: 0,
			lines: category ? [{ category, amount, memo: '' }] : [],
			peerRef: null
		};
		const target = transferTarget(r.payee);

		if (r.payee === 'Starting Balance') {
			base.kind = 'opening';
		} else if (/^(Reconciliation|Manual) Balance Adjustment/.test(r.payee)) {
			base.kind = 'adjustment';
		} else if (isLedger(target)) {
			ledgerFromCardSide -= amount;
			if (isSplit && amount > 0) {
				base.kind = 'partner_payment';
				base.personId = a.partner!;
				base.lines = [];
			} else {
				// A whole charge moved to the partner: it's entirely their share.
				base.partnerShare = amount;
				base.lines = [];
				issues.push({
					code: 'charge_fully_partner',
					message: `Whole transaction moved to ${target}`,
					amount,
					date: r.date,
					ref
				});
			}
		} else if (target) {
			base.kind = 'transfer';
			base.payee = `Transfer: ${tanukiName(target)}`;
		} else if (a.role === 'pot' && amount > 0 && category === READY_TO_ASSIGN) {
			base.kind = 'partner_contribution';
			base.personId = a.partner!;
			base.lines = [];
		} else if (isSplit && !isHalfCategory(category)) {
			// Not split in YNAB, but everything on a split account is shared (D2).
			const { self, partner } = splitShare(amount, pct);
			base.partnerShare = partner;
			base.lines = category ? [{ category, amount: self, memo: '' }] : [];
		}
		if (base.kind === 'regular' && !category && a.onBudget) {
			// Keep your part as an uncategorised line, so it shows as needing a category.
			const yours = amount - base.partnerShare;
			base.lines = yours ? [{ category: null, amount: yours, memo: '' }] : [];
			issues.push({
				code: 'uncategorised',
				message: `"${r.payee}" has no category`,
				amount,
				date: r.date,
				ref
			});
		}
		transactions.push(base);
	}

	// ---- Pair the two sides of each transfer ------------------------------------------------
	const sourceOf = new Map<string, string>();
	for (const rows of ynabTxns) sourceOf.set(`ynab:${rows[0].index}`, rows[0].account);
	const targetOf = new Map<string, string>();
	for (const rows of ynabTxns) {
		const t = transferTarget(rows[0].payee);
		if (rows.length === 1 && t) targetOf.set(`ynab:${rows[0].index}`, t);
	}
	const open = new Map<string, TxnPlan[]>();
	const key = (date: string, from: string, to: string, amt: Cents) =>
		`${date}|${from}|${to}|${amt}`;
	for (const t of transactions.filter((x) => x.kind === 'transfer')) {
		const from = sourceOf.get(t.ref)!;
		const to = targetOf.get(t.ref)!;
		const waiting = open.get(key(t.date, to, from, -t.amount));
		if (waiting?.length) {
			const peer = waiting.shift()!;
			peer.peerRef = t.ref;
			t.peerRef = peer.ref;
		} else {
			const k = key(t.date, from, to, t.amount);
			open.set(k, [...(open.get(k) ?? []), t]);
		}
	}
	for (const t of [...open.values()].flat()) {
		issues.push({
			code: 'transfer_unpaired',
			message: `Transfer in ${t.account} has no matching other side`,
			amount: t.amount,
			date: t.date,
			ref: t.ref
		});
	}

	// ---- Categories and groups ---------------------------------------------------------------
	const groups = new Map<string, GroupPlan>();
	const categories = new Map<string, CategoryPlan>();
	const addCategory = (c: CategoryRef) => {
		const k = `${c.group}\u0000${c.name}`;
		if (categories.has(k)) return;
		const isRta = c.group === READY_TO_ASSIGN.group && c.name === READY_TO_ASSIGN.name;
		const isCard = c.group === 'Credit Card Payments';
		const cardAccount = isCard && accountNames.has(c.name) ? tanukiName(c.name) : null;
		const hidden = c.group === 'Hidden Categories';
		if (!groups.has(c.group)) groups.set(c.group, { name: c.group, hidden });
		categories.set(k, {
			...c,
			kind: isRta ? 'ready_to_assign' : isCard ? 'card_payment' : 'regular',
			cardAccount,
			hidden
		});
	};
	addCategory(READY_TO_ASSIGN);
	const planHistory: ImportPlan['planHistory'] = [];
	for (const p of plan) {
		const c = categoryOf(p)!;
		addCategory(c);
		planHistory.push({ ...p, group: c.group, category: c.name });
	}
	for (const t of transactions) for (const l of t.lines) if (l.category) addCategory(l.category);
	for (const s of scheduled) if (s.category) addCategory(s.category);

	// ---- Final consistency checks -----------------------------------------------------------
	for (const t of transactions) {
		if (t.lines.length && t.lines.reduce((s, l) => s + l.amount, 0) !== t.amount - t.partnerShare) {
			throw new Error(`Lines do not add up for ${t.ref}`);
		}
	}

	return {
		people: [
			{ id: config.self.id, name: config.self.name, isSelf: true },
			...(config.partners ?? []).map((p) => ({ ...p, isSelf: false }))
		],
		accounts: [...accountNames]
			.filter((n) => !isLedger(n))
			.map((n) => {
				const a = acct(n);
				const shared = a.role === 'split' || a.role === 'pot';
				return {
					name: tanukiName(n),
					sourceName: n,
					kind: a.kind,
					onBudget: a.onBudget,
					closed: a.closed,
					role: shared ? (a.role as 'split' | 'pot') : null,
					partnerId: shared ? a.partner! : null,
					partnerSharePct: shared ? (a.partnerSharePct ?? DEFAULT_SHARE) : null
				};
			}),
		groups: [...groups.values()],
		categories: [...categories.values()],
		transactions,
		scheduled,
		planHistory,
		issues,
		checks: {
			ledgerMirrorTotal,
			ledgerFromCardSide,
			rowsTotal: register.length,
			rowsUsed: used.size
		}
	};
}
