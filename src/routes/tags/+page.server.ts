import { fail } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/client.ts';
import {
	deleteTag,
	listTags,
	mergeTag,
	renameTag,
	TagProblem,
	taggedTransactions,
	tagTotals,
	unusedTags
} from '#lib/server/tags.ts';
import type { Actions, PageServerLoad } from './$types';

/** Every tag with its totals; ?show=<id> lists one tag's transactions. */
export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const tags = listTags(db);
	const show = Number(url.searchParams.get('show'));
	const shown = tags.find((t) => t.id === show) ?? null;
	return {
		totals: tagTotals(db),
		unused: unusedTags(db),
		tags,
		shown,
		picked: shown ? taggedTransactions(db, shown.id) : null
	};
};

const tagId = (f: FormData, name = 'id') => {
	const n = Number(f.get(name));
	return Number.isInteger(n) && n > 0 ? n : null;
};

export const actions: Actions = {
	renameTag: async ({ request }) => {
		const f = await request.formData();
		const id = tagId(f);
		if (!id) return fail(400);
		try {
			renameTag(getDb(), id, String(f.get('name') ?? ''));
		} catch (e) {
			if (e instanceof TagProblem) return fail(400, { message: e.message });
			throw e;
		}
	},
	mergeTag: async ({ request }) => {
		const f = await request.formData();
		const from = tagId(f);
		const into = tagId(f, 'into');
		if (!from || !into) return fail(400, { message: 'Choose the tag to merge into.' });
		mergeTag(getDb(), from, into);
	},
	deleteTag: async ({ request }) => {
		const id = tagId(await request.formData());
		if (!id) return fail(400);
		deleteTag(getDb(), id);
	}
};
