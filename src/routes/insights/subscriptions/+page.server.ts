import { redirect } from '@sveltejs/kit';

/** Subscriptions moved out of Insights to the sidebar. */
export const load = ({ url }) => redirect(308, `/subscriptions${url.search}`);
