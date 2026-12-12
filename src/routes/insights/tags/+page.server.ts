import { redirect } from '@sveltejs/kit';

/** Tags moved out of Insights to the sidebar. */
export const load = ({ url }) => redirect(308, `/tags${url.search}`);
