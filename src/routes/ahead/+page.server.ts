import { getDb } from '#lib/server/db/client.ts';
import { forecast } from '#lib/server/forecast.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ parent }) => {
	const { today } = await parent();
	return { forecast: forecast(getDb(), today) };
};
