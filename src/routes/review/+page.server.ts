import { getDb } from '#lib/server/db/client.ts';
import { addMonths, budgetStart } from '#lib/server/budget/budget.ts';
import { firstMonth, pickOf, transactionsFor } from '#lib/server/insights.ts';
import { lastFinished, markReviewSeen, monthReview } from '#lib/server/review.ts';
import type { Actions, PageServerLoad } from './$types';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The review of one finished month: the last one, or an earlier one. */
export const load: PageServerLoad = async ({ url, parent }) => {
	const { today } = await parent();
	const db = getDb();
	const oldest = firstMonth(db, today);
	const last = lastFinished(today);
	const start = budgetStart(db);
	const first = start && start > oldest ? start : oldest;
	if (!start || last < first)
		return { month: null, review: null, prev: null, next: null, show: null, picked: null };

	const asked = url.searchParams.get('month');
	let month = asked && MONTH.test(asked) ? asked : last;
	if (month > last) month = last;
	if (month < first) month = first;

	const show = url.searchParams.get('show');
	const pick = pickOf(show);
	return {
		month,
		review: monthReview(db, month, today),
		prev: month > first ? addMonths(month, -1) : null,
		next: month < last ? addMonths(month, 1) : null,
		show,
		picked: pick ? transactionsFor(db, { from: month, to: month }, pick) : null
	};
};

export const actions: Actions = {
	/** Sent by the page once a review is on screen (not on hover, when the data is only
	 * fetched ahead): it clears the Inbox note for that month. */
	seen: async ({ request }) => {
		const month = String((await request.formData()).get('month') ?? '');
		if (MONTH.test(month)) markReviewSeen(getDb(), month);
	}
};
