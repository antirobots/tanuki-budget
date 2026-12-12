import { getDb } from '#lib/server/db/client.ts';
import { firstMonth } from '#lib/server/insights.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ parent }) => {
	const { today } = await parent();
	return { firstMonth: firstMonth(getDb(), today) };
};
