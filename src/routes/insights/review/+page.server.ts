import { redirect } from '@sveltejs/kit';

/** Review moved out of Insights to the sidebar. */
export const load = ({ url }) => redirect(308, `/review${url.search}`);
