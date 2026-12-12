import { redirect } from '@sveltejs/kit';

/** Look ahead moved out of Insights to the sidebar. */
export const load = ({ url }) => redirect(308, `/ahead${url.search}`);
