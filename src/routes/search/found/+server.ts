/** The sidebar's search drop-down: the first few matches, with the count and total. */
import { json } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/client.ts';
import { search } from '#lib/server/search.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => {
	const found = search(getDb(), url.searchParams.get('q') ?? '', {}, 8);
	return json({
		count: found.count,
		total: found.total,
		rows: found.rows.map((r) => ({
			id: r.id,
			date: r.date,
			payee:
				r.kind === 'transfer' && r.transferAccount ? `Transfer: ${r.transferAccount}` : r.payee,
			category: r.lineCount > 1 ? 'Split' : r.categoryName,
			account: r.accountName,
			accountId: r.accountId,
			amount: r.amount
		}))
	});
};
