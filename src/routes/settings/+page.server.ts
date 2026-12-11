import { fail, redirect } from '@sveltejs/kit';
import { dbPath, getDb } from '#lib/server/db/client.ts';
import { backupDir, backupStatus, backUpNow } from '#lib/server/backup.ts';
import { getAppearance, setAppearance } from '#lib/server/appearance.ts';
import { setWarnBelow, warnBelow } from '#lib/server/forecast.ts';
import { everydayChoices, setEverydayGroups } from '#lib/server/pace.ts';
import { connectionState } from '#lib/server/simplefin/sync.ts';
import { listRules } from '#lib/server/inbox/rules.ts';
import { parseMoney } from '#lib/money.ts';
import { safeReturn } from '#lib/server/auth/pages.ts';
import { categoriesLookRight, guideState, hideGuide } from '#lib/server/guide.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const db = getDb();
	const bank = connectionState(db);
	return {
		appearance: getAppearance(db),
		warnBelow: warnBelow(db),
		/** Groups that can count as everyday spending (Spending pace). */
		everyday: everydayChoices(db),
		backup: backupStatus(backupDir(dbPath())),
		/** A line about each page Settings leads to, so you can tell without opening it. */
		bank: {
			connected: bank.connected,
			linked: bank.accounts.filter((a) => a.accountId !== null).length,
			fetchedAt: bank.fetchedAt,
			problem: bank.problem,
			toLink: bank.toLink,
			quiet: bank.problem ? [] : bank.quiet.map((b) => b.org)
		},
		rules: listRules(db).length,
		guide: (() => {
			const g = guideState(db);
			return g
				? { visible: g.visible, done: g.steps.filter((s) => s.done).length, of: g.steps.length }
				: null;
		})(),
		login: locals.user!.login
	};
};

/** The guide's buttons live here so they are never undo steps. From the card they go back to
 * the page they were on. */
async function guideAction(request: Request, run: () => void) {
	const back = String((await request.formData()).get('back') ?? '');
	run();
	if (back) redirect(303, safeReturn(back));
}

export const actions: Actions = {
	hideGuide: async ({ request }) => {
		await guideAction(request, () => hideGuide(getDb(), true));
		return { guideShown: false };
	},
	showGuide: async ({ request }) => {
		await guideAction(request, () => hideGuide(getDb(), false));
		return { guideShown: true };
	},
	categoriesOk: async ({ request }) => {
		await guideAction(request, () => categoriesLookRight(getDb()));
	},
	appearance: async ({ request }) => {
		const form = await request.formData();
		setAppearance(getDb(), { theme: form.get('theme'), font: form.get('font') });
		return { saved: true };
	},
	backup: async () => {
		try {
			backUpNow(getDb(), backupDir(dbPath()));
		} catch (e) {
			return fail(500, { backupProblem: `The backup didn't work: ${(e as Error).message}` });
		}
		return { backedUp: true };
	},
	/** Which groups are everyday spending, for Spending pace. */
	everyday: async ({ request }) => {
		const ids = (await request.formData())
			.getAll('group')
			.map(Number)
			.filter((n) => Number.isInteger(n));
		setEverydayGroups(getDb(), ids);
		return { everydaySaved: true };
	},
	/** Look ahead warns when an account would drop below this. */
	forecast: async ({ request }) => {
		const typed = String((await request.formData()).get('warnBelow') ?? '').trim();
		let amount: number;
		try {
			amount = typed ? parseMoney(typed) : 0;
		} catch {
			return fail(400, { warnProblem: `“${typed}” isn't an amount.` });
		}
		setWarnBelow(getDb(), amount);
		return { warnSaved: true };
	}
};
