/** Adding accounts, and changing how one looks (its icon), closing it, ordering them. */
import type { DB } from './db/index.ts';
import type { Cents } from '../money.ts';
import type { AccountKind } from './import/ynab/convert.ts';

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

export type NewAccountType = 'checking' | 'card' | 'loan' | 'tracked';

/** What each kind of account a person can add is, in plain words, and how it's stored. */
export const ACCOUNT_TYPES: Record<
	NewAccountType,
	{
		label: string;
		help: string;
		kind: AccountKind;
		onBudget: boolean;
		/** A loan's balance is entered in its own setup, on its page. */
		asksBalance: boolean;
		balanceLabel: string;
	}
> = {
	checking: {
		label: 'Checking or savings',
		help: 'Money you can spend or save. It goes in your budget.',
		kind: 'cash',
		onBudget: true,
		asksBalance: true,
		balanceLabel: 'Balance today'
	},
	card: {
		label: 'Credit card',
		help: 'Spending on it comes out of your categories.',
		kind: 'credit',
		onBudget: true,
		asksBalance: true,
		balanceLabel: 'Amount you owe today'
	},
	loan: {
		label: 'Loan or mortgage',
		help: "You'll enter its details on its page next.",
		kind: 'loan',
		onBudget: false,
		asksBalance: false,
		balanceLabel: ''
	},
	tracked: {
		label: 'Investment or other',
		help: 'Counted in your net worth, not in your budget.',
		kind: 'investment',
		onBudget: false,
		asksBalance: true,
		balanceLabel: 'Balance today'
	}
};

export const CARD_PAYMENT_GROUP = 'Credit Card Payments';

export interface NewAccount {
	name: string;
	type: NewAccountType;
	/** As typed: for a card, what is owed (positive). Ignored for a loan. */
	balance: Cents;
	today: string;
}

/** The group for card payment categories, made (right after Ready to Assign's) if needed. */
function cardPaymentGroup(db: DB): number {
	const existing = db
		.prepare('SELECT id FROM category_groups WHERE name = ?')
		.pluck()
		.get(CARD_PAYMENT_GROUP) as number | undefined;
	if (existing !== undefined) return existing;
	const after =
		(db
			.prepare(
				`SELECT MAX(g.sort) FROM category_groups g JOIN categories c ON c.group_id = g.id
				 WHERE c.kind = 'ready_to_assign'`
			)
			.pluck()
			.get() as number | null) ?? -1;
	db.prepare('UPDATE category_groups SET sort = sort + 1 WHERE sort > ?').run(after);
	return Number(
		db
			.prepare('INSERT INTO category_groups (name, hidden, sort) VALUES (?, 0, ?)')
			.run(CARD_PAYMENT_GROUP, after + 1).lastInsertRowid
	);
}

/**
 * Add an account, with its balance today as a starting balance. Checking money goes to
 * Ready to Assign. A card's debt doesn't: its payment category covers it. A card also gets
 * that category. Returns the new account's id.
 */
export function addAccount(db: DB, a: NewAccount): number {
	const name = a.name.trim().replace(/\s+/g, ' ');
	if (!name) throw new AccountProblem('Give the account a name.');
	if (name.length > 60) throw new AccountProblem('Use a shorter name (60 characters or fewer).');
	const type = ACCOUNT_TYPES[a.type];
	if (!type) throw new AccountProblem('Pick what kind of account it is.');
	if (!Number.isSafeInteger(a.balance)) throw new AccountProblem('That balance is not an amount.');
	return db.transaction(() => {
		if (db.prepare('SELECT 1 FROM accounts WHERE name = ? COLLATE NOCASE').get(name))
			throw new AccountProblem(`You already have an account called “${name}”.`);
		const sort = db
			.prepare('SELECT COALESCE(MAX(sort), -1) + 1 FROM accounts')
			.pluck()
			.get() as number;
		const id = Number(
			db
				.prepare('INSERT INTO accounts (name, kind, on_budget, sort) VALUES (?, ?, ?, ?)')
				.run(name, type.kind, type.onBudget ? 1 : 0, sort).lastInsertRowid
		);
		const amount = !type.asksBalance ? 0 : a.type === 'card' ? -a.balance : a.balance;
		if (amount !== 0) {
			const txn = Number(
				db
					.prepare(
						`INSERT INTO transactions (account_id, date, payee, amount, cleared, kind, source, approved)
						 VALUES (?, ?, 'Starting Balance', ?, 'cleared', 'opening', 'manual', 1)`
					)
					.run(id, a.today, amount).lastInsertRowid
			);
			if (a.type === 'checking') {
				const rta = db
					.prepare(`SELECT id FROM categories WHERE kind = 'ready_to_assign' ORDER BY id LIMIT 1`)
					.pluck()
					.get() as number | undefined;
				if (rta === undefined) throw new AccountProblem('Tanuki has not been set up yet.');
				db.prepare(
					'INSERT INTO transaction_lines (transaction_id, category_id, amount) VALUES (?, ?, ?)'
				).run(txn, rta, amount);
			}
		}
		if (a.type === 'card') {
			const group = cardPaymentGroup(db);
			const sortInGroup = db
				.prepare('SELECT COALESCE(MAX(sort), -1) + 1 FROM categories WHERE group_id = ?')
				.pluck()
				.get(group) as number;
			db.prepare(
				`INSERT INTO categories (group_id, name, kind, account_id, sort)
				 VALUES (?, ?, 'card_payment', ?, ?)`
			).run(group, name, id, sortInGroup);
		}
		return id;
	})();
}
