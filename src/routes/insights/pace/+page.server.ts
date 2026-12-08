import { getDb } from '#lib/server/db/client.ts';
import { addMonths, monthOf } from '#lib/server/budget/budget.ts';
import { spendingPace } from '#lib/server/pace.ts';
import type { PageServerLoad } from './$types';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Spending pace for one month: this one, or an earlier one to see how it went. */
export const load: PageServerLoad = async ({ url, parent }) => {
	const { today, firstMonth } = await parent();
	const current = monthOf(today);
	const asked = url.searchParams.get('month');
	let month = asked && MONTH.test(asked) ? asked : current;
	if (month > current) month = current;
	if (month < firstMonth) month = firstMonth;
	return {
		month,
		current,
		pace: spendingPace(getDb(), month, today),
		prev: month > firstMonth ? addMonths(month, -1) : null,
		next: month < current ? addMonths(month, 1) : null
	};
};
