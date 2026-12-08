import { getDb } from '#lib/server/db/client.ts';
import type { LayoutServerLoad } from './$types';

/** The first month with any transactions: where "All time" starts. */
export const load: LayoutServerLoad = async ({ parent }) => {
	const { today } = await parent();
	const first = getDb().prepare('SELECT MIN(date) FROM transactions').pluck().get() as
		string | null;
	return { firstMonth: (first ?? today).slice(0, 7) };
};
