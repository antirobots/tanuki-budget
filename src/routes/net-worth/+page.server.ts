import { redirect } from '@sveltejs/kit';

/** Net worth moved under Insights (2026-12-06). */
export const load = () => redirect(308, '/insights/net-worth');
