import { todayIso } from '#lib/format.ts';
import { getDb } from '#lib/server/db/client.ts';
import { listAccounts } from '#lib/server/queries.ts';
import { inboxCount } from '#lib/server/inbox/queries.ts';
import { partnerLines } from '#lib/server/split.ts';
import { potLines } from '#lib/server/pot.ts';
import { undoState } from '#lib/server/undo.ts';
import { syncLoans } from '#lib/server/loan.ts';
import { enterDue } from '#lib/server/scheduled.ts';
import { guideState } from '#lib/server/guide.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
	const today = todayIso();
	// Sign-in and setup pages: no sidebar, and nothing from any household.
	if (!locals.user) {
		return {
			signedIn: false as const,
			userName: null,
			today,
			accounts: [] as ReturnType<typeof listAccounts>,
			inboxCount: 0,
			partners: [] as ReturnType<typeof partnerLines>,
			pots: [] as ReturnType<typeof potLines>,
			undo: { undo: null, redo: null, lastId: null } as ReturnType<typeof undoState>,
			guide: null as ReturnType<typeof guideState>
		};
	}
	const db = getDb();
	// Loan payments that have fallen due since the last visit (D5), before balances are read.
	syncLoans(db, today);
	// Scheduled transactions whose date has come.
	enterDue(db, today);
	return {
		signedIn: true as const,
		userName: locals.user.login.name,
		today,
		accounts: listAccounts(db, today),
		inboxCount: inboxCount(db),
		/** "Sam owes $25.00", shown under a split account. */
		partners: partnerLines(db, today),
		/** "You owe the pot $40.00", shown under each shared pot. */
		pots: potLines(db, today),
		/** What Undo and Redo would do. */
		undo: undoState(db),
		/** The Get started card, on a new install. */
		guide: guideState(db)
	};
};
