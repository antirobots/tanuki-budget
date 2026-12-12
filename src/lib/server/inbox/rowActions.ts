/**
 * What you can do to one transaction, as page actions shared by the Inbox and account
 * pages (both show TransactionRow, which posts to these).
 */
import { fail, type RequestEvent } from '@sveltejs/kit';
import { getDb } from '../db/client.ts';
import { parseMoney } from '../../money.ts';
import {
	approve,
	editTransaction,
	LinesDontAddUp,
	makeTransfer,
	NeedsCategory,
	resolveDuplicate,
	setLines,
	setSplit,
	type SplitChoice,
	undoTransfer
} from './actions.ts';
import { addTag, removeTag, TagProblem } from '../tags.ts';
import { flagSubscription, SubscriptionProblem, unflagSubscription } from '../subscriptions.ts';
import { todayIso } from '../../format.ts';

const id = (form: FormData, name = 'id') => {
	const n = Number(form.get(name));
	return Number.isInteger(n) && n > 0 ? n : null;
};

/** '' means "no category"; otherwise a category id. */
const categoryOf = (form: FormData) => {
	const v = form.get('category');
	if (v === null) return undefined;
	return v === '' ? null : Number(v);
};

type Event = Pick<RequestEvent, 'request'>;

export const rowActions = {
	edit: async ({ request }: Event) => {
		const form = await request.formData();
		const txn = id(form);
		if (!txn) return fail(400);
		editTransaction(getDb(), txn, {
			payee: form.get('payee')?.toString(),
			categoryId: categoryOf(form),
			memo: form.get('memo')?.toString()
		});
	},

	approve: async ({ request }: Event) => {
		const form = await request.formData();
		const txn = id(form);
		if (!txn) return fail(400);
		try {
			approve(getDb(), txn, {
				payee: form.get('payee')?.toString(),
				categoryId: categoryOf(form),
				memo: form.get('memo')?.toString()
			});
		} catch (e) {
			if (e instanceof NeedsCategory) return fail(400, { message: e.message });
			throw e;
		}
	},

	split: async ({ request }: Event) => {
		const form = await request.formData();
		const txn = id(form);
		const choice = form.get('choice');
		let split: SplitChoice;
		if (choice === 'default' || choice === 'mine' || choice === 'theirs') split = choice;
		else {
			const pct = Number(form.get('pct'));
			if (!Number.isInteger(pct) || pct < 0 || pct > 100)
				return fail(400, { message: 'Enter a share from 0 to 100.' });
			split = { partnerPct: pct };
		}
		if (!txn) return fail(400);
		setSplit(getDb(), txn, split);
	},

	/** Save a transaction spread over several categories (amounts as typed, without sign). */
	lines: async ({ request }: Event) => {
		const form = await request.formData();
		const txn = id(form);
		if (!txn) return fail(400);
		const db = getDb();
		const amount = db.prepare('SELECT amount FROM transactions WHERE id = ?').pluck().get(txn);
		if (typeof amount !== 'number') return fail(404);
		const sign = amount < 0 ? -1 : 1;
		const categories = form.getAll('line_category');
		const amounts = form.getAll('line_amount');
		const lines = [];
		for (let i = 0; i < categories.length; i++) {
			let cents: number;
			try {
				cents = parseMoney(String(amounts[i] ?? ''));
			} catch {
				return fail(400, { message: `“${amounts[i]}” isn't an amount.` });
			}
			if (cents === 0) continue;
			const c = String(categories[i]);
			lines.push({ categoryId: c === '' ? null : Number(c), amount: sign * cents });
		}
		try {
			setLines(db, txn, lines);
		} catch (e) {
			if (e instanceof LinesDontAddUp) return fail(400, { message: e.message });
			throw e;
		}
	},

	transfer: async ({ request }: Event) => {
		const form = await request.formData();
		const txn = id(form);
		const account = id(form, 'account');
		if (!txn) return fail(400);
		if (!account) return fail(400, { message: 'Choose the other account.' });
		makeTransfer(getDb(), txn, account);
	},

	untransfer: async ({ request }: Event) => {
		const txn = id(await request.formData());
		if (!txn) return fail(400);
		undoTransfer(getDb(), txn);
	},

	/** Put a tag (by name; a new one is made) on this transaction. */
	tagAdd: async ({ request }: Event) => {
		const form = await request.formData();
		const txn = id(form);
		if (!txn) return fail(400);
		try {
			addTag(getDb(), [txn], String(form.get('tag') ?? ''));
		} catch (e) {
			if (e instanceof TagProblem) return fail(400, { message: e.message });
			throw e;
		}
	},

	tagRemove: async ({ request }: Event) => {
		const form = await request.formData();
		const txn = id(form);
		const tag = id(form, 'tagId');
		if (!txn || !tag) return fail(400);
		removeTag(getDb(), [txn], tag);
	},

	/** Mark this charge's payee (at this amount) as a subscription, repeating as chosen. */
	subscriptionMark: async ({ request }: Event) => {
		const form = await request.formData();
		const txn = id(form);
		if (!txn) return fail(400);
		try {
			flagSubscription(getDb(), txn, String(form.get('subRepeat') ?? '1:month'));
		} catch (e) {
			if (e instanceof SubscriptionProblem) return fail(400, { message: e.message });
			throw e;
		}
	},

	/** Not a subscription (any more): unmarks a flagged one, hides a found one. */
	subscriptionUnmark: async ({ request }: Event) => {
		const txn = id(await request.formData());
		if (!txn) return fail(400);
		try {
			unflagSubscription(getDb(), txn, todayIso());
		} catch (e) {
			if (e instanceof SubscriptionProblem) return fail(400, { message: e.message });
			throw e;
		}
	},

	duplicate: async ({ request }: Event) => {
		const form = await request.formData();
		const txn = id(form);
		if (!txn) return fail(400);
		resolveDuplicate(getDb(), txn, form.get('same') === 'yes');
	}
};
