import { getDb } from '#lib/server/db/client.ts';
import { addMonths, budgetStart } from '#lib/server/budget/budget.ts';
import { pickOf, transactionsFor } from '#lib/server/insights.ts';
import { lastFinished, markReviewSeen, monthReview } from '#lib/server/review.ts';
import type { PageServerLoad } from './$types';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The review of one finished month: the last one, or an earlier one. */
export const load: PageServerLoad = async ({ url, parent }) => {
	const { today, firstMonth } = await parent();
	const db = getDb();
	const last = lastFinished(today);
	const start = budgetStart(db);
	const first = start && start > firstMonth ? start : firstMonth;
	if (!start || last < first)
		return { month: null, review: null, prev: null, next: null, show: null, picked: null };

	const asked = url.searchParams.get('month');
	let month = asked && MONTH.test(asked) ? asked : last;
	if (month > last) month = last;
	if (month < first) month = first;

	// Opening a review clears its Inbox note.
	markReviewSeen(db, month);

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
