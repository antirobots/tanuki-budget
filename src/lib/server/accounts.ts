/** Changing how an account looks (its icon). */
import type { DB } from './db/index.ts';

export class AccountProblem extends Error {}

export type AccountIconInput =
	| { kind: 'emoji'; emoji: string }
	| { kind: 'badge'; letters: string; color: string }
	| { kind: 'image'; type: string; bytes: Uint8Array }
	| null;

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'];
/** Plenty for a small icon, and keeps the database small. */
export const MAX_ICON_BYTES = 300_000;

export function setAccountIcon(db: DB, accountId: number, icon: AccountIconInput) {
	if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(accountId))
		throw new AccountProblem('No such account.');
	const set = db.prepare(
		'UPDATE accounts SET icon_kind = ?, icon = ?, icon_color = ?, icon_image = ? WHERE id = ?'
	);
	if (!icon) {
		set.run(null, null, null, null, accountId);
		return;
	}
	if (icon.kind === 'emoji') {
		const e = icon.emoji.trim();
		if (!e || e.length > 16 || !/\p{Extended_Pictographic}/u.test(e))
			throw new AccountProblem('Pick an emoji.');
		set.run('emoji', e, null, null, accountId);
	} else if (icon.kind === 'badge') {
		const letters = icon.letters.trim().slice(0, 3);
		if (!letters) throw new AccountProblem('Type one to three letters for the badge.');
		if (!/^#[0-9a-f]{6}$/i.test(icon.color)) throw new AccountProblem('Pick a colour.');
		set.run('badge', letters, icon.color.toLowerCase(), null, accountId);
	} else {
		if (!IMAGE_TYPES.includes(icon.type))
			throw new AccountProblem('Use a PNG, JPEG, WebP, GIF or SVG picture.');
		if (icon.bytes.length > MAX_ICON_BYTES)
			throw new AccountProblem('That picture is too big; use one under 300 KB.');
		const src = `data:${icon.type};base64,${Buffer.from(icon.bytes).toString('base64')}`;
		set.run('image', null, null, src, accountId);
	}
}

/**
 * Close an account (or reopen it). Its history stays; it moves to Closed in the sidebar.
 * An account tracked outside the budget (a paid-off loan, say) has any leftover balance
 * zeroed with an adjustment first. A budget account has to be at $0.00 already: zeroing
 * it would change the budget, so move the money out first.
 */
export function setAccountClosed(db: DB, accountId: number, closed: boolean, today: string) {
	const a = db.prepare('SELECT on_budget FROM accounts WHERE id = ?').get(accountId) as
		{ on_budget: number } | undefined;
	if (!a) throw new AccountProblem('No such account.');
	db.transaction(() => {
		if (closed) {
			const balance = db
				.prepare('SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE account_id = ?')
				.pluck()
				.get(accountId) as number;
			if (balance !== 0) {
				if (a.on_budget)
					throw new AccountProblem(
						'Its balance must be $0.00 to close it: move what is left to another account first.'
					);
				db.prepare(
					`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source, approved)
					 VALUES (?, ?, 'Balance zeroed when closed', ?, 'reconciled', 'adjustment', 'manual', 1)`
				).run(accountId, today, -balance);
			}
		}
		db.prepare('UPDATE accounts SET closed = ? WHERE id = ?').run(closed ? 1 : 0, accountId);
	})();
}

/**
 * Put accounts in the order given (the sidebar, after dragging one). Only the accounts
 * given move; the order of each sidebar section is what matters, so a section's accounts
 * are given together.
 */
export function setAccountOrder(db: DB, ids: number[]) {
	if (!ids.length || ids.some((id) => !Number.isInteger(id)) || new Set(ids).size !== ids.length)
		throw new AccountProblem('That order of accounts is not right.');
	const set = db.prepare('UPDATE accounts SET sort = ? WHERE id = ?');
	db.transaction(() => ids.forEach((id, i) => set.run(i, id)))();
}
