/** Tagging many transactions at once: page actions shared by account pages and Search. */
import { fail, type RequestEvent } from '@sveltejs/kit';
import { getDb } from './db/client.ts';
import { addTag, removeTag, TagProblem } from './tags.ts';

const ids = (form: FormData) =>
	form
		.getAll('ids')
		.map(Number)
		.filter((n) => Number.isInteger(n) && n > 0);

type Event = Pick<RequestEvent, 'request'>;

export const tagActions = {
	/** "Tag N transactions": a tag by name (made if new) on every one ticked. */
	tagMany: async ({ request }: Event) => {
		const form = await request.formData();
		const txns = ids(form);
		if (!txns.length) return fail(400, { message: 'Tick some transactions first.' });
		try {
			return { tagged: addTag(getDb(), txns, String(form.get('tag') ?? '')) };
		} catch (e) {
			if (e instanceof TagProblem) return fail(400, { message: e.message });
			throw e;
		}
	},

	/** "Remove tag": take one tag off every one ticked. */
	untagMany: async ({ request }: Event) => {
		const form = await request.formData();
		const txns = ids(form);
		const tag = Number(form.get('tagId'));
		if (!txns.length || !Number.isInteger(tag) || tag <= 0) return fail(400);
		return { untagged: removeTag(getDb(), txns, tag) };
	}
};
