import { fail } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/client.ts';
import { todayIso } from '#lib/format.ts';
import { ScheduleProblem } from '#lib/server/scheduled.ts';
import {
	findSubscriptions,
	markSeen,
	notesFor,
	scheduleFound,
	setCancelled,
	setHidden,
	unflagKey,
	SubscriptionProblem
} from '#lib/server/subscriptions.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ parent }) => {
	const { today } = await parent();
	const db = getDb();
	const subs = findSubscriptions(db, today);
	const notes = notesFor(subs, today);
	// Seen here, so the Inbox doesn't show them again.
	markSeen(
		db,
		notes.map((n) => n.id)
	);
	return {
		today,
		notes,
		// eslint-disable-next-line @typescript-eslint/no-unused-vars
		subs: subs.map(({ charges, ...s }) => s)
	};
};

function act(run: (key: string, form: FormData) => void) {
	return async ({ request }: { request: Request }) => {
		const form = await request.formData();
		const key = String(form.get('key') ?? '');
		if (!key) return fail(400, { message: 'Pick a charge.' });
		try {
			run(key, form);
		} catch (e) {
			if (e instanceof SubscriptionProblem || e instanceof ScheduleProblem)
				return fail(400, { message: e.message });
			throw e;
		}
	};
}

export const actions: Actions = {
	schedule: act((key) => {
		scheduleFound(getDb(), key, todayIso());
	}),
	unmark: act((key) => unflagKey(getDb(), key, todayIso())),
	hide: act((key) => setHidden(getDb(), key, true)),
	show: act((key) => setHidden(getDb(), key, false)),
	cancelled: act((key, form) => setCancelled(getDb(), key, String(form.get('last') ?? ''))),
	notCancelled: act((key) => setCancelled(getDb(), key, null))
};
