import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/client.ts';
import {
	ACCOUNT_TYPES,
	AccountProblem,
	addAccount,
	type NewAccountType
} from '#lib/server/accounts.ts';
import { todayIso } from '#lib/format.ts';
import { parseMoney } from '#lib/money.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	types: (Object.keys(ACCOUNT_TYPES) as NewAccountType[]).map((key) => ({
		key,
		label: ACCOUNT_TYPES[key].label,
		help: ACCOUNT_TYPES[key].help,
		asksBalance: ACCOUNT_TYPES[key].asksBalance,
		balanceLabel: ACCOUNT_TYPES[key].balanceLabel
	}))
});

export const actions: Actions = {
	// Named, not the default action: only a named action ("?/add") is recorded as an undo step.
	add: async ({ request }) => {
		const form = await request.formData();
		const name = String(form.get('name') ?? '');
		const type = String(form.get('type') ?? '');
		const typed = String(form.get('balance') ?? '').trim();
		const kept = { name, type, balance: typed };
		if (!(type in ACCOUNT_TYPES))
			return fail(400, { ...kept, problem: 'Pick what kind of account it is.' });
		let balance = 0;
		if (ACCOUNT_TYPES[type as NewAccountType].asksBalance && typed) {
			try {
				balance = parseMoney(typed);
			} catch {
				return fail(400, {
					...kept,
					problem: `“${typed}” isn't an amount. Try something like 1250.00.`
				});
			}
		}
		let id: number;
		try {
			id = addAccount(getDb(), { name, type: type as NewAccountType, balance, today: todayIso() });
		} catch (e) {
			if (e instanceof AccountProblem) return fail(400, { ...kept, problem: e.message });
			throw e;
		}
		redirect(303, `/accounts/${id}`);
	}
};
