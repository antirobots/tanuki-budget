import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/client.ts';
import { AccountProblem, setAccountOrder } from '#lib/server/accounts.ts';
import type { Actions } from './$types';

/** The sidebar's account order, posted after dragging an account. */
export const actions: Actions = {
	order: async ({ request }) => {
		const ids = String((await request.formData()).get('ids') ?? '')
			.split(',')
			.map(Number);
		try {
			setAccountOrder(getDb(), ids);
		} catch (e) {
			if (e instanceof AccountProblem) return fail(400, { message: e.message });
			throw e;
		}
	}
};

export const load = () => redirect(303, '/');
