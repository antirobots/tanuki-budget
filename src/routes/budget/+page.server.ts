import { monthActivity } from '#lib/server/budget/activity.ts';
import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/client.ts';
import {
	addMonths,
	budgetStart,
	monthBudget,
	monthOf,
	moveMoney,
	setAssigned,
	setCategoryNote,
	setMonthNote,
	startBudget
} from '#lib/server/budget/budget.ts';
import {
	AUTO_ASSIGN,
	autoAssign,
	autoAssigned,
	categoryHistory,
	type AutoAssign
} from '#lib/server/budget/autoassign.ts';
import { clearTarget, setTarget, type TargetKind } from '#lib/server/budget/targets.ts';
import {
	addCategory,
	addGroup,
	CategoryProblem,
	deleteCategory,
	editCategory,
	isUnused,
	moveCategory,
	moveGroup,
	renameGroup,
	setCategoryHidden,
	setCategoryIcon,
	setGroupIcon,
	setGroupHidden
} from '#lib/server/budget/categories.ts';
import { categoryOptions } from '#lib/server/inbox/queries.ts';
import { dismissIssue, fixIssue, healthCheck, HealthProblem } from '#lib/server/budget/health.ts';
import { parseMoney } from '#lib/money.ts';
import { spendingPace } from '#lib/server/pace.ts';
import { todayIso } from '#lib/format.ts';
import type { Actions, PageServerLoad } from './$types';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS: TargetKind[] = ['weekly', 'biweekly', 'monthly', 'yearly', 'by_date'];
/** How far ahead you can plan. */
const MONTHS_AHEAD = 12;

export const load: PageServerLoad = async ({ url, parent }) => {
	const { today } = await parent();
	const db = getDb();
	const start = budgetStart(db);
	const current = monthOf(today);
	if (!start) return { started: false as const, current, pace: null };

	const asked = url.searchParams.get('month');
	const last = addMonths(current, MONTHS_AHEAD);
	let month = asked && MONTH.test(asked) ? asked : current;
	if (month < start) month = start;
	if (month > last) month = last;
	const budget = monthBudget(db, month);
	const history = categoryHistory(db, month);
	/** For each category, what each auto-assign option would set Assigned to. */
	const autoValues: Record<number, Record<AutoAssign, number>> = {};
	for (const c of budget.groups.flatMap((g) => g.categories))
		autoValues[c.id] = Object.fromEntries(
			AUTO_ASSIGN.map((o) => [o, autoAssigned(o, c, history.get(c.id))])
		) as Record<AutoAssign, number>;
	return {
		started: true as const,
		current,
		budget,
		autoValues,
		/** Everyday spending against the budget (Spending pace); null when it's off. */
		pace: spendingPace(db, month, today),
		/** Each category's transactions this month (what its Activity is made of). */
		activity: monthActivity(db, month),
		/** Categories that were never used, so can be deleted rather than hidden. */
		unused: budget.groups
			.flatMap((g) => g.categories)
			.filter((c) => isUnused(db, c.id))
			.map((c) => c.id),
		/** What doesn't add up right now (empty when all is well). */
		health: healthCheck(db, today),
		prev: month > start ? addMonths(month, -1) : null,
		next: month < last ? addMonths(month, 1) : null,
		categories: categoryOptions(db)
	};
};

const amountOf = (form: FormData, name = 'amount') => {
	try {
		return parseMoney(String(form.get(name) ?? ''));
	} catch {
		return null;
	}
};

export const actions: Actions = {
	start: async ({ request }) => {
		const month = String((await request.formData()).get('month'));
		if (!MONTH.test(month)) return fail(400, { message: 'Pick a month.' });
		startBudget(getDb(), month);
		redirect(303, `/budget?month=${month}`);
	},

	assign: async ({ request }) => {
		const form = await request.formData();
		const month = String(form.get('month'));
		const category = Number(form.get('category'));
		const amount = amountOf(form);
		if (!MONTH.test(month) || !category) return fail(400);
		if (amount === null) return fail(400, { message: `“${form.get('amount')}” isn't an amount.` });
		setAssigned(getDb(), month, category, amount);
	},

	move: async ({ request }) => {
		const form = await request.formData();
		const month = String(form.get('month'));
		const category = Number(form.get('category'));
		const other = Number(form.get('other'));
		const amount = amountOf(form);
		if (!MONTH.test(month) || !category) return fail(400);
		if (!other) return fail(400, { message: 'Choose where the money goes or comes from.' });
		if (amount === null || amount <= 0) return fail(400, { message: 'Enter an amount to move.' });
		const toOther = form.get('direction') === 'to';
		moveMoney(getDb(), month, toOther ? category : other, toOther ? other : category, amount);
	},

	autoAssign: async ({ request }) => {
		const form = await request.formData();
		const month = str(form, 'month');
		const option = str(form, 'option') as AutoAssign;
		if (!MONTH.test(month) || !AUTO_ASSIGN.includes(option)) return fail(400);
		const ids = str(form, 'categories')
			.split(',')
			.map(Number)
			.filter((n) => n > 0);
		autoAssign(getDb(), month, option, ids.length ? ids : null);
	},

	healthFix: async ({ request }) => {
		const key = str(await request.formData(), 'key');
		try {
			fixIssue(getDb(), key, todayIso());
		} catch (e) {
			if (e instanceof HealthProblem) return fail(400, { message: e.message });
			throw e;
		}
	},

	healthDismiss: async ({ request }) => {
		dismissIssue(getDb(), str(await request.formData(), 'key'), todayIso());
	},

	categoryNote: async ({ request }) => {
		const form = await request.formData();
		const category = num(form, 'category');
		if (!category) return fail(400);
		setCategoryNote(getDb(), category, str(form, 'note'));
	},

	monthNote: async ({ request }) => {
		const form = await request.formData();
		const month = str(form, 'month');
		if (!MONTH.test(month)) return fail(400);
		setMonthNote(getDb(), month, str(form, 'note'));
	},

	target: async ({ request }) => {
		const form = await request.formData();
		const category = Number(form.get('category'));
		const kind = String(form.get('kind'));
		if (!category) return fail(400);
		if (kind === 'none') {
			clearTarget(getDb(), category);
			return;
		}
		if (!KINDS.includes(kind as TargetKind)) return fail(400);
		const amount = amountOf(form);
		if (amount === null || amount <= 0) return fail(400, { message: 'Enter the target amount.' });
		const start = str(form, 'start');
		const due = str(form, 'due');
		const monthOfYear = Number(form.get('monthOfYear'));
		const dueDay = Number(form.get('dueDay')) || null;
		const everyMonths = kind === 'monthly' ? Number(form.get('every')) || 1 : 1;
		const firstDue = str(form, 'firstDue');
		if (everyMonths > 1 && !DATE.test(firstDue))
			return fail(400, { message: 'Choose the next date it’s due.' });
		if ((kind === 'weekly' || kind === 'biweekly') && !DATE.test(start))
			return fail(400, {
				message: kind === 'weekly' ? 'Choose the day.' : 'Choose one of the dates.'
			});
		if (kind === 'by_date' && !DATE.test(due))
			return fail(400, { message: 'Choose the date it’s needed by.' });
		if (kind === 'yearly' && !(monthOfYear >= 1 && monthOfYear <= 12))
			return fail(400, { message: 'Choose the month it’s due each year.' });
		setTarget(getDb(), category, {
			kind: kind as TargetKind,
			amount,
			mode: form.get('mode') === 'refill' ? 'refill' : 'set_aside',
			startDate: start || null,
			dueDate: due || null,
			monthOfYear: monthOfYear || null,
			dueDay: dueDay && dueDay >= 1 && dueDay <= 31 ? dueDay : null,
			everyMonths: everyMonths > 1 && everyMonths <= 12 ? everyMonths : null,
			firstDue: everyMonths > 1 ? firstDue : null
		});
	},

	catSave: categoryAction((db, f) =>
		editCategory(db, num(f, 'category'), { name: str(f, 'name'), groupId: num(f, 'group') })
	),
	catAdd: categoryAction((db, f) => {
		addCategory(db, num(f, 'group'), str(f, 'name'));
	}),
	catHide: categoryAction((db, f) =>
		setCategoryHidden(db, num(f, 'category'), f.get('hidden') === '1')
	),
	catOrder: categoryAction((db, f) => moveCategory(db, num(f, 'category'), step(f))),
	catDelete: categoryAction((db, f) => deleteCategory(db, num(f, 'category'))),
	catIcon: categoryAction((db, f) => setCategoryIcon(db, num(f, 'category'), str(f, 'icon'))),
	groupIcon: categoryAction((db, f) => setGroupIcon(db, num(f, 'group'), str(f, 'icon'))),
	groupSave: categoryAction((db, f) => renameGroup(db, num(f, 'group'), str(f, 'name'))),
	groupAdd: categoryAction((db, f) => {
		addGroup(db, str(f, 'name'));
	}),
	groupHide: categoryAction((db, f) =>
		setGroupHidden(db, num(f, 'group'), f.get('hidden') === '1')
	),
	groupOrder: categoryAction((db, f) => moveGroup(db, num(f, 'group'), step(f)))
};

const num = (f: FormData, name: string) => Number(f.get(name));
const str = (f: FormData, name: string) => String(f.get(name) ?? '');
const step = (f: FormData): -1 | 1 => (f.get('step') === '-1' ? -1 : 1);

/** A category-tools action: problems the person can fix come back as a message. */
function categoryAction(run: (db: ReturnType<typeof getDb>, form: FormData) => void) {
	return async ({ request }: { request: Request }) => {
		const form = await request.formData();
		try {
			run(getDb(), form);
		} catch (e) {
			if (e instanceof CategoryProblem) return fail(400, { message: e.message });
			throw e;
		}
	};
}
