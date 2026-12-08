import { fail } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/client.ts';
import {
	accountHistory,
	addGroup,
	historyLines,
	linkHistoryLines,
	arrangeAccount,
	moveGroup,
	netWorthHistory,
	netWorthOn,
	NetWorthProblem,
	saveGroup,
	setLeaveOutLabel,
	updateBalance
} from '#lib/server/networth.ts';
import { parseMoney } from '#lib/money.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ parent }) => {
	const { today } = await parent();
	const db = getDb();
	const history = netWorthHistory(db, today);
	return {
		now: netWorthOn(db, today),
		history,
		/** Each account on the same dates as the chart, for the small charts. */
		accounts: accountHistory(
			db,
			history.map((p) => p.date),
			today
		),
		/** Imported history lines, to link to the accounts they were. */
		historyLines: historyLines(db, today),
		groups: db.prepare('SELECT id, name FROM net_worth_groups ORDER BY sort, id').all() as {
			id: number;
			name: string;
		}[]
	};
};

/** Net worth actions: problems you can fix come back as a message. */
function action(run: (form: FormData) => void) {
	return async ({ request }: { request: Request }) => {
		const form = await request.formData();
		try {
			run(form);
		} catch (e) {
			if (e instanceof NetWorthProblem) return fail(400, { message: e.message });
			throw e;
		}
	};
}
const str = (f: FormData, n: string) => String(f.get(n) ?? '');
const num = (f: FormData, n: string) => Number(f.get(n));
const money = (f: FormData, n: string) => {
	try {
		return parseMoney(str(f, n));
	} catch {
		throw new NetWorthProblem(`“${str(f, n)}” isn't an amount.`);
	}
};

export const actions: Actions = {
	updateBalance: action((f) =>
		updateBalance(getDb(), num(f, 'account'), str(f, 'date'), money(f, 'balance'))
	),
	arrange: action((f) =>
		arrangeAccount(getDb(), num(f, 'account'), num(f, 'group'), f.get('leaveOut') === 'on')
	),
	saveGroup: action((f) => {
		const share = str(f, 'share').trim();
		saveGroup(getDb(), num(f, 'group'), str(f, 'name'), share === '' ? null : Number(share));
	}),
	addGroup: action((f) => {
		addGroup(getDb(), str(f, 'name'));
	}),
	moveGroup: action((f) => moveGroup(getDb(), num(f, 'group'), f.get('step') === '-1' ? -1 : 1)),
	leaveOutLabel: action((f) => setLeaveOutLabel(getDb(), str(f, 'label'))),
	linkHistory: action((f) => {
		const accounts = f.getAll('account').map(String);
		linkHistoryLines(
			getDb(),
			f.getAll('line').map((l, i) => ({
				line: String(l),
				accountId: accounts[i] ? Number(accounts[i]) : null
			}))
		);
	})
};
