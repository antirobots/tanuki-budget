import { getDb } from '#lib/server/db/client.ts';
import { search } from '#lib/server/search.ts';
import { listTags } from '#lib/server/tags.ts';
import { tagActions } from '#lib/server/tagActions.ts';
import type { Actions, PageServerLoad } from './$types';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const load: PageServerLoad = ({ url }) => {
	const q = url.searchParams.get('q') ?? '';
	const from = url.searchParams.get('from') ?? '';
	const to = url.searchParams.get('to') ?? '';
	const range = { from: DATE.test(from) ? from : undefined, to: DATE.test(to) ? to : undefined };
	return { q, from, to, found: search(getDb(), q, range, 500), allTags: listTags(getDb()) };
};

export const actions: Actions = tagActions;
