import { error, fail } from '@sveltejs/kit';
import { todayIso } from '#lib/format.ts';
import { tagActions } from '#lib/server/tagActions.ts';
import { listTags } from '#lib/server/tags.ts';
import { getDb } from '#lib/server/db/client.ts';
import { receiveFiles } from '#lib/server/inbox/importer.ts';
import { batchResults } from '#lib/server/inbox/queries.ts';
import { readUploads, uploadedFiles } from '#lib/server/inbox/uploads.ts';
import { AccountProblem, setAccountClosed, setAccountIcon } from '#lib/server/accounts.ts';
import { accountRows, categoryOptions } from '#lib/server/inbox/queries.ts';
import { rowActions } from '#lib/server/inbox/rowActions.ts';
import {
	addStatement,
	openPeriod,
	recordSettleUp,
	removeStatement,
	setPartnerStart,
	setStatementDay,
	SplitProblem,
	splitSummary,
	statements,
	suggestedStart
} from '#lib/server/split.ts';
import { PotProblem, potSummary, releaseOwed, setPotPrompt } from '#lib/server/pot.ts';
import {
	LoanProblem,
	loanSummary,
	setLenderBalance,
	setLoanLimits,
	setUpLoan
} from '#lib/server/loan.ts';
import { parseMoney } from '#lib/money.ts';
import { pageOf } from '#lib/server/search.ts';
import {
	confirmSchedule,
	deleteSchedule,
	enterDue,
	listSchedules,
	saveSchedule,
	ScheduleProblem,
	type Unit
} from '#lib/server/scheduled.ts';
import {
	addTransaction,
	clearedBalance,
	EntryProblem,
	knownPayees,
	reconcile
} from '#lib/server/entry.ts';
import type { Actions, PageServerLoad } from './$types';

const PAGE_SIZE = 100;

export const load: PageServerLoad = async ({ params, url, parent }) => {
	const { accounts, today } = await parent();
	const account = accounts.find((a) => String(a.id) === params.id);
	if (!account) error(404, 'No such account');

	// ?show=<transaction>: open the page it's on (from search) and point it out.
	const showId = Number(url.searchParams.get('show')) || null;
	const shown = showId ? pageOf(getDb(), showId, PAGE_SIZE) : null;
	const show = shown && shown.accountId === account.id ? showId : null;
	const pageNo =
		shown && show ? shown.page : Math.max(1, Number(url.searchParams.get('page')) || 1);
	const { rows, total } = accountRows(getDb(), account.id, {
		limit: PAGE_SIZE,
		offset: (pageNo - 1) * PAGE_SIZE
	});
	const db = getDb();
	const split =
		account.role === 'split'
			? {
					summary: splitSummary(db, account.id, today),
					statements: statements(db, account.id, today, 12),
					open: openPeriod(db, account.id),
					suggested: suggestedStart(db, account.id, today)
				}
			: null;
	const pot = account.role === 'pot' ? potSummary(db, account.id, today) : null;
	const loan = account.kind === 'loan' ? { summary: loanSummary(db, account.id, today) } : null;
	return {
		account,
		rows,
		total,
		pageNo,
		show,
		pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
		split,
		pot,
		loan,
		categories: categoryOptions(db),
		allTags: listTags(db),
		schedules: listSchedules(db, account.id),
		cleared: clearedBalance(db, account.id),
		payees: knownPayees(db)
	};
};

/** Account actions: problems you can fix come back as a message. */
function accountAction(run: (accountId: number) => void) {
	return async ({ params }: { params: { id: string } }) => {
		try {
			run(Number(params.id));
		} catch (e) {
			if (e instanceof AccountProblem) return fail(400, { message: e.message });
			throw e;
		}
	};
}

/** Split-account actions: problems you can fix come back as a message. */
function splitAction(run: (accountId: number, form: FormData) => void) {
	return async ({ request, params }: { request: Request; params: { id: string } }) => {
		const form = await request.formData();
		try {
			run(Number(params.id), form);
		} catch (e) {
			if (
				e instanceof SplitProblem ||
				e instanceof PotProblem ||
				e instanceof LoanProblem ||
				e instanceof ScheduleProblem ||
				e instanceof EntryProblem
			)
				return fail(400, { message: e.message });
			throw e;
		}
	};
}

/** "$70.00" as typed → cents; a bad amount is a problem to report. */
function money(form: FormData, name: string): number {
	try {
		return parseMoney(String(form.get(name) ?? ''));
	} catch {
		throw new SplitProblem(`“${form.get(name)}” isn't an amount.`);
	}
}

export const actions: Actions = {
	// Category, payee, share, transfers and approving, as in the Inbox.
	...rowActions,
	...tagActions,

	addStatement: splitAction((id, f) =>
		addStatement(getDb(), id, String(f.get('date') ?? ''), money(f, 'newBalance'))
	),
	removeStatement: splitAction((id, f) =>
		removeStatement(getDb(), id, String(f.get('date') ?? ''))
	),
	statementDay: splitAction((id, f) => setStatementDay(getDb(), id, Number(f.get('day')))),
	partnerStart: splitAction((id, f) =>
		setPartnerStart(getDb(), id, String(f.get('date') ?? ''), money(f, 'amount'))
	),
	settleUp: splitAction((id, f) =>
		recordSettleUp(
			getDb(),
			id,
			String(f.get('date') ?? ''),
			money(f, 'amount'),
			String(f.get('note') ?? '')
		)
	),

	// Shared pots (D4).
	release: async ({ request, params }) => {
		await request.formData();
		try {
			releaseOwed(getDb(), Number(params.id), todayIso());
		} catch (e) {
			if (e instanceof PotProblem) return fail(400, { message: e.message });
			throw e;
		}
	},
	closeAccount: accountAction((id) => setAccountClosed(getDb(), id, true, todayIso())),
	reopenAccount: accountAction((id) => setAccountClosed(getDb(), id, false, todayIso())),
	loanSetup: splitAction((id, f) => {
		const rate = Number(String(f.get('rate') ?? '').replace('%', ''));
		if (!(rate >= 0 && rate < 100)) throw new LoanProblem('Enter the interest rate, e.g. 3.99.');
		const s = (n: string) => String(f.get(n) ?? '');
		setUpLoan(
			getDb(),
			id,
			{
				rateBp: Math.round(rate * 100),
				compounding: s('compounding') === 'monthly' ? 'monthly' : 'semi_annual',
				payment: money(f, 'payment'),
				frequency:
					(['weekly', 'biweekly', 'monthly'] as const).find((x) => x === s('frequency')) ??
					'monthly',
				nextDue: s('nextDue'),
				maturityDate: s('maturity') || null
			},
			{ date: s('balanceDate'), owed: money(f, 'balance') },
			todayIso()
		);
	}),
	/** The lender's prepayment limits, for the what-if. */
	loanLimits: splitAction((id, f) => {
		const lump = String(f.get('lump') ?? '').trim();
		const pct = String(f.get('increase') ?? '')
			.trim()
			.replace('%', '');
		if (pct && !Number.isFinite(Number(pct))) throw new LoanProblem(`“${pct}” isn't a percent.`);
		setLoanLimits(getDb(), id, {
			lumpPerYear: lump ? Math.abs(money(f, 'lump')) : null,
			increasePct: pct ? Number(pct) : null
		});
	}),
	lenderBalance: splitAction((id, f) =>
		setLenderBalance(getDb(), id, String(f.get('date') ?? ''), money(f, 'balance'), todayIso())
	),
	/** Add or change a scheduled transaction. */
	schedule: splitAction((id, f) => {
		const s = (name: string) => String(f.get(name) ?? '').trim();
		const [every, unit] = s('repeat').split(':');
		let amount: number;
		try {
			amount = Math.abs(parseMoney(s('amount')));
		} catch {
			throw new ScheduleProblem(`“${s('amount')}” isn't an amount.`);
		}
		saveSchedule(getDb(), {
			id: Number(s('id')) || undefined,
			accountId: id,
			nextDate: s('date'),
			payee: s('payee'),
			memo: s('memo'),
			amount: s('direction') === 'in' ? amount : -amount,
			categoryId: Number(s('category')) || null,
			every: Number(every),
			unit: unit as Unit,
			transferAccountId: s('kind') === 'transfer' ? Number(s('transfer')) || -1 : null
		});
	}),
	/**
	 * A transaction typed in. With a repeat, or dated after today, it's a scheduled one
	 * instead (entered now if its first date has come).
	 */
	addTransaction: splitAction((id, f) => {
		const s = (name: string) => String(f.get(name) ?? '').trim();
		const out = s('outflow') ? Math.abs(money(f, 'outflow')) : 0;
		const into = s('inflow') ? Math.abs(money(f, 'inflow')) : 0;
		if (out && into) throw new EntryProblem('Enter an outflow or an inflow, not both.');
		const t = {
			accountId: id,
			date: s('date'),
			payee: s('payee'),
			memo: s('memo'),
			amount: into - out,
			categoryId: Number(s('category')) || null
		};
		const db = getDb();
		const today = todayIso();
		if (s('repeat') === 'never' && t.date <= today) {
			addTransaction(db, t);
			return;
		}
		const [every, unit] = s('repeat') === 'never' ? ['1', 'once'] : s('repeat').split(':');
		saveSchedule(db, { ...t, nextDate: t.date, every: Number(every), unit: unit as Unit });
		enterDue(db, today);
	}),
	/** The bank's balance: "yes" when it matches what has cleared, or the balance typed. */
	reconcile: splitAction((id, f) => {
		const db = getDb();
		const kind = db.prepare('SELECT kind FROM accounts WHERE id = ?').pluck().get(id);
		let balance: number;
		if (f.get('matches') === 'yes') balance = clearedBalance(db, id);
		else {
			if (!String(f.get('balance') ?? '').trim())
				throw new EntryProblem("Enter the bank's balance.");
			const typed = money(f, 'balance');
			// Cards: typed as what you owe.
			balance = kind === 'credit' ? -typed : typed;
		}
		reconcile(db, id, balance, todayIso());
	}),
	scheduleOk: splitAction((_, f) => confirmSchedule(getDb(), Number(f.get('id')))),
	scheduleDelete: splitAction((_, f) => deleteSchedule(getDb(), Number(f.get('id')))),
	potPrompt: splitAction((id, f) => {
		const typed = String(f.get('amount') ?? '').trim();
		setPotPrompt(getDb(), id, typed ? money(f, 'amount') : null);
	}),

	/** Change the account's icon: an emoji, letters on a colour, a picture, or none. */
	icon: async ({ request, params }) => {
		const form = await request.formData();
		const kind = form.get('kind');
		const file = form.get('image');
		if (kind === 'image' && !(file instanceof File && file.size > 0))
			return fail(400, { message: 'Choose a picture first.' });
		if (!['emoji', 'badge', 'image', 'none'].includes(String(kind))) return fail(400);
		try {
			setAccountIcon(
				getDb(),
				Number(params.id),
				kind === 'emoji'
					? { kind, emoji: String(form.get('emoji') ?? '') }
					: kind === 'badge'
						? {
								kind,
								letters: String(form.get('letters') ?? ''),
								color: String(form.get('color') ?? '')
							}
						: kind === 'image' && file instanceof File && file.size > 0
							? { kind, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }
							: null
			);
		} catch (e) {
			if (e instanceof AccountProblem) return fail(400, { message: e.message });
			throw e;
		}
	},

	/** Bank downloads dropped on this account's page go into this account. */
	upload: async ({ request, params }) => {
		const accountId = Number(params.id);
		const db = getDb();
		if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(accountId))
			error(404, 'No such account');
		const files = uploadedFiles(await request.formData());
		if (!files.length) return fail(400, { message: 'Choose one or more bank downloads first.' });
		const batch = receiveFiles(db, await readUploads(files), { accountId });
		return { imported: batchResults(db, batch) };
	}
};
