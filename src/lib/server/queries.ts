/** Read models for the app's screens. Plain SQL, one function per question. */
import type { Cents } from '../money';
import type { DB } from './db';
import { bankChecks, type BankCheck } from './bankbalance.ts';
import { quietAccounts } from './simplefin/quiet.ts';

export interface AccountSummary {
	id: number;
	name: string;
	kind: string;
	onBudget: boolean;
	closed: boolean;
	role: 'split' | 'pot' | null;
	partnerName: string | null;
	partnerSharePct: number | null;
	balance: Cents;
	/** Cards only: the part of the balance still pending (0 for other accounts). */
	pending: Cents;
	icon: AccountIcon | null;
	/** The latest balance the bank reported, against Tanuki's that day (open accounts). */
	bank: BankCheck | null;
	/** Linked to a bank through SimpleFIN that has sent nothing new since this day. */
	quietSince: string | null;
}

/** How an account is pictured: an emoji, a coloured letter badge, or a small picture. */
export type AccountIcon =
	| { kind: 'emoji'; emoji: string }
	| { kind: 'badge'; letters: string; color: string }
	| { kind: 'image'; src: string };

function accountIcon(r: Record<string, unknown>): AccountIcon | null {
	if (r.icon_kind === 'emoji' && r.icon) return { kind: 'emoji', emoji: r.icon as string };
	if (r.icon_kind === 'badge' && r.icon)
		return {
			kind: 'badge',
			letters: r.icon as string,
			color: (r.icon_color as string) ?? '#666666'
		};
	if (r.icon_kind === 'image' && r.icon_image)
		return { kind: 'image', src: r.icon_image as string };
	return null;
}

export function listAccounts(db: DB, asOf: string): AccountSummary[] {
	const checks = bankChecks(db);
	const quiet = quietAccounts(db, asOf);
	return (
		db
			.prepare(
				`SELECT a.id, a.name, a.kind, a.on_budget, a.closed, a.role, a.partner_share_pct,
				        a.icon_kind, a.icon, a.icon_color, a.icon_image,
				        p.name AS partner_name,
				        COALESCE((SELECT SUM(t.amount) FROM transactions t
				                  WHERE t.account_id = a.id AND t.date <= ?), 0) AS balance,
				        CASE WHEN a.kind = 'credit' THEN
				          COALESCE((SELECT SUM(t.amount) FROM transactions t
				                    WHERE t.account_id = a.id AND t.date <= ? AND t.cleared = 'uncleared'), 0)
				        ELSE 0 END AS pending
				 FROM accounts a LEFT JOIN people p ON p.id = a.partner_id
				 ORDER BY a.closed, a.on_budget DESC, a.sort IS NULL, a.sort, a.name`
			)
			.all(asOf, asOf) as Record<string, unknown>[]
	).map((r) => ({
		id: r.id as number,
		name: r.name as string,
		kind: r.kind as string,
		onBudget: r.on_budget === 1,
		closed: r.closed === 1,
		role: r.role as AccountSummary['role'],
		partnerName: r.partner_name as string | null,
		partnerSharePct: r.partner_share_pct as number | null,
		balance: r.balance as number,
		pending: r.pending as number,
		icon: accountIcon(r),
		bank: r.closed === 1 ? null : (checks.get(r.id as number) ?? null),
		quietSince: r.closed === 1 ? null : (quiet.get(r.id as number) ?? null)
	}));
}
