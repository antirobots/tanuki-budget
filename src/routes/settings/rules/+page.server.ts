import { fail } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/client.ts';
import { categoryOptions } from '#lib/server/inbox/queries.ts';
import {
	applyToInbox,
	deleteRule,
	listRules,
	RuleProblem,
	saveRule
} from '#lib/server/inbox/rules.ts';
import { listTags } from '#lib/server/tags.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const db = getDb();
	return { rules: listRules(db), categories: categoryOptions(db), allTags: listTags(db) };
};

const str = (f: FormData, n: string) => String(f.get(n) ?? '').trim();

/** Problems you can fix come back as a message; the rest are real errors. */
function ruleAction(run: (form: FormData) => Record<string, unknown> | void) {
	return async ({ request }: { request: Request }) => {
		try {
			return run(await request.formData()) ?? undefined;
		} catch (e) {
			if (e instanceof RuleProblem) return fail(400, { message: e.message });
			throw e;
		}
	};
}

export const actions: Actions = {
	/**
	 * Add or change a rule. Posted from here and from a transaction's details ("Always use a
	 * category for…"), whose boxes are named rule….
	 */
	save: ruleAction((f) => {
		const db = getDb();
		// From a transaction the boxes are named rule… (the row has its own id and category).
		const fromRow = f.has('rulePayee');
		const get = (n: string) => str(f, fromRow ? `rule${n[0].toUpperCase()}${n.slice(1)}` : n);
		const payee = get('payee');
		const id = saveRule(db, {
			id: fromRow ? undefined : Number(str(f, 'id')) || undefined,
			payee,
			match: get('match'),
			categoryId: Number(get('category')) || null,
			// Tags are set on this page only; a rule saved from a transaction keeps its tags.
			tags: fromRow ? undefined : str(f, 'tags').split(',')
		});
		const filled = f.get(fromRow ? 'ruleInbox' : 'inbox') ? applyToInbox(db, id) : 0;
		return { saved: payee, filled };
	}),
	delete: ruleAction((f) => {
		deleteRule(getDb(), Number(str(f, 'id')));
	}),
	apply: ruleAction((f) => ({ filled: applyToInbox(getDb(), Number(str(f, 'id'))) }))
};
