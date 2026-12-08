import { fail } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/client.ts';
import {
	connect,
	connectionState,
	disconnect,
	fetchNow,
	linkAccount,
	SimplefinProblem
} from '#lib/server/simplefin/sync.ts';
import { todayIso } from '#lib/format.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const db = getDb();
	return {
		bank: connectionState(db),
		today: todayIso(),
		/** Accounts a SimpleFIN account can be linked to. */
		targets: db
			.prepare(
				`SELECT id, name, on_budget AS onBudget, kind FROM accounts WHERE closed = 0
				 ORDER BY on_budget DESC, sort, name`
			)
			.all() as { id: number; name: string; onBudget: number; kind: string }[]
	};
};

/** A problem you can fix comes back as a message; anything else is a real error. */
function bankAction<T extends Record<string, unknown> | undefined>(
	run: (form: FormData) => T | Promise<T>
) {
	return async ({ request }: { request: Request }) => {
		try {
			return await run(await request.formData());
		} catch (e) {
			if (e instanceof SimplefinProblem) return fail(400, { message: e.message });
			throw e;
		}
	};
}

export const actions: Actions = {
	connect: bankAction(async (form) => {
		await connect(getDb(), String(form.get('token') ?? ''));
		// Straight away, so the accounts to link are listed.
		await fetchNow(getDb());
		return { connected: true };
	}),
	fetchBank: bankAction(async () => {
		const s = await fetchNow(getDb());
		return { fetched: s.added };
	}),
	link: bankAction((form) => {
		const choice = String(form.get('account') ?? '');
		const sf = String(form.get('sf') ?? '');
		if (choice === '') return undefined;
		const { movedFrom } = linkAccount(getDb(), sf, choice === 'out' ? null : Number(choice));
		return { linked: true, movedFrom };
	}),
	disconnect: bankAction(() => {
		disconnect(getDb());
		return { disconnected: true };
	})
};
