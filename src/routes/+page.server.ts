import { fail } from '@sveltejs/kit';
import { listTags } from '#lib/server/tags.ts';
import { getDb } from '#lib/server/db/client.ts';
import { approveReady } from '#lib/server/inbox/actions.ts';
import { rowActions } from '#lib/server/inbox/rowActions.ts';
import { assignAccount, receiveFiles } from '#lib/server/inbox/importer.ts';
import {
	categoryOptions,
	dismissImportResults,
	importStatus,
	inboxRows
} from '#lib/server/inbox/queries.ts';
import { readUploads, uploadedFiles } from '#lib/server/inbox/uploads.ts';
import { connectionState, fetchNow, SimplefinProblem } from '#lib/server/simplefin/sync.ts';
import { markSeen, unseenNotes } from '#lib/server/subscriptions.ts';
import { markReviewSeen, reviewNote } from '#lib/server/review.ts';
import { todayIso } from '#lib/format.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const db = getDb();
	return {
		rows: inboxRows(db),
		categories: categoryOptions(db),
		allTags: listTags(db),
		files: importStatus(db),
		/** News from the subscription finder not seen yet. */
		subscriptionNotes: unseenNotes(db, todayIso()),
		/** "November in review is ready", from the 1st until opened or dismissed. */
		reviewNote: reviewNote(db, todayIso()),
		today: todayIso(),
		bank: (() => {
			const s = connectionState(db);
			return {
				connected: s.connected,
				problem: s.problem,
				messages: s.messages,
				toLink: s.toLink,
				// A failing connection already says so; quiet banks are news only while it works.
				quiet: s.problem ? [] : s.quiet
			};
		})()
	};
};

const id = (form: FormData, name = 'id') => {
	const n = Number(form.get(name));
	return Number.isInteger(n) && n > 0 ? n : null;
};

export const actions: Actions = {
	upload: async ({ request }) => {
		const form = await request.formData();
		const files = uploadedFiles(form);
		if (!files.length) return fail(400, { message: 'Choose one or more bank downloads first.' });
		receiveFiles(getDb(), await readUploads(files));
	},

	assign: async ({ request }) => {
		const form = await request.formData();
		const fileId = id(form, 'file');
		const accountId = id(form, 'account');
		if (!fileId || !accountId) return fail(400, { message: 'Pick the account for this file.' });
		assignAccount(getDb(), fileId, accountId);
	},

	/** Fetch from the banks linked through SimpleFIN now, rather than waiting for the day's. */
	fetchBank: async () => {
		try {
			await fetchNow(getDb());
		} catch (e) {
			if (e instanceof SimplefinProblem) return fail(400, { message: e.message });
			throw e;
		}
	},

	/** "Got it" on the subscription notes. */
	seenSubscriptions: async ({ request }) => {
		const ids = (await request.formData()).getAll('note').map(String);
		markSeen(getDb(), ids);
	},

	/** "Got it" on the month in review note. */
	seenReview: async ({ request }) => {
		const month = String((await request.formData()).get('month') ?? '');
		if (/^\d{4}-\d{2}$/.test(month)) markReviewSeen(getDb(), month);
	},

	dismiss: () => {
		dismissImportResults(getDb());
	},

	approveReady: () => {
		approveReady(getDb());
	},

	...rowActions
};
