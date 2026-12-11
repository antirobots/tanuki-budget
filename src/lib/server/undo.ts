/**
 * Undo and redo for everything you do in the app (UAT 2026-11-29).
 *
 * - Each request that changes something is one step (recordStep). While a step is being
 *   recorded, triggers on every table keep each changed row's values before and after.
 * - Undo puts the rows of the latest step back as they were; redo applies it again. A new
 *   change after an undo drops what could have been redone, as in any editor.
 * - The last 100 steps are kept, in the database, so a reload doesn't lose them.
 */
import type { DB } from './db/index.ts';
import { formatMoney } from '../money.ts';

export const KEEP_STEPS = 100;

/** Tables that are history or bookkeeping, not something you change. */
const UNTRACKED = new Set([
	'schema_migrations',
	'undo_steps',
	'undo_changes',
	'undo_recording',
	'ynab_plan_history',
	'import_issues',
	'subscription_seen',
	'review_seen'
]);

interface TableInfo {
	name: string;
	columns: string[];
	/** The table's own id is SQLite's rowid (an INTEGER PRIMARY KEY). */
	idIsRowid: boolean;
}

function tables(db: DB): TableInfo[] {
	return (
		db
			.prepare(
				`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
			)
			.pluck()
			.all() as string[]
	)
		.filter((t) => !UNTRACKED.has(t))
		.map((name) => {
			const cols = db.prepare(`PRAGMA table_info("${name}")`).all() as {
				name: string;
				type: string;
				pk: number;
			}[];
			const pks = cols.filter((c) => c.pk > 0);
			return {
				name,
				columns: cols.map((c) => c.name),
				idIsRowid: pks.length === 1 && pks[0].type.toUpperCase() === 'INTEGER'
			};
		});
}

const q = (s: string) => `"${s.replaceAll('"', '""')}"`;

/** (Re)make the triggers that record changes, so they match the tables as they are now. */
export function ensureUndoTriggers(db: DB) {
	const existing = db
		.prepare(
			`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'undo\\_%' ESCAPE '\\'`
		)
		.pluck()
		.all() as string[];
	db.transaction(() => {
		for (const t of existing) db.exec(`DROP TRIGGER ${q(t)}`);
		if (!db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'undo_recording'`).get()) return;
		const step = `(SELECT step_id FROM undo_recording WHERE only = 1)`;
		for (const t of tables(db)) {
			const json = (row: 'OLD' | 'NEW') =>
				`json_object(${t.columns.map((c) => `'${c.replaceAll("'", "''")}', ${row}.${q(c)}`).join(', ')})`;
			const when = `WHEN ${step} IS NOT NULL`;
			db.exec(`
				CREATE TRIGGER ${q(`undo_${t.name}_insert`)} AFTER INSERT ON ${q(t.name)} ${when} BEGIN
					INSERT INTO undo_changes (step_id, tbl, op, row_id, new)
					VALUES (${step}, '${t.name}', 'insert', NEW.rowid, ${json('NEW')});
				END;
				CREATE TRIGGER ${q(`undo_${t.name}_update`)} AFTER UPDATE ON ${q(t.name)} ${when} BEGIN
					INSERT INTO undo_changes (step_id, tbl, op, row_id, old, new)
					VALUES (${step}, '${t.name}', 'update', OLD.rowid, ${json('OLD')}, ${json('NEW')});
				END;
				CREATE TRIGGER ${q(`undo_${t.name}_delete`)} AFTER DELETE ON ${q(t.name)} ${when} BEGIN
					INSERT INTO undo_changes (step_id, tbl, op, row_id, old)
					VALUES (${step}, '${t.name}', 'delete', OLD.rowid, ${json('OLD')});
				END;
			`);
		}
	})();
}

/** Labels that already say what happened. A bank fetch also re-tags rows already there with
 * the bank's IDs, so counting what it touched would overstate what it brought. */
const SAYS_ENOUGH = new Set(['Fetched from SimpleFIN']);

/** Start recording a step. Returns its id, for endStep. */
export function beginStep(db: DB, label: string): number {
	const id = Number(
		db
			.prepare('INSERT INTO undo_steps (label, at) VALUES (?, ?)')
			.run(label, new Date().toISOString()).lastInsertRowid
	);
	db.prepare('UPDATE undo_recording SET step_id = ? WHERE only = 1').run(id);
	return id;
}

/**
 * Stop recording. A step that changed nothing is dropped; otherwise it gets a label that
 * says what it touched, anything that could have been redone is dropped, and only the
 * latest steps are kept.
 */
export function endStep(db: DB, id: number, describe = true) {
	db.transaction(() => {
		db.prepare('UPDATE undo_recording SET step_id = NULL WHERE only = 1').run();
		const changed = db
			.prepare('SELECT COUNT(*) FROM undo_changes WHERE step_id = ?')
			.pluck()
			.get(id);
		if (!changed) {
			db.prepare('DELETE FROM undo_steps WHERE id = ?').run(id);
			return;
		}
		const label = db.prepare('SELECT label FROM undo_steps WHERE id = ?').pluck().get(id) as string;
		if (describe && !SAYS_ENOUGH.has(label)) {
			const what = subjectOf(db, id);
			if (what)
				db.prepare('UPDATE undo_steps SET label = ? WHERE id = ?').run(`${label} ${what}`, id);
		}
		db.prepare('DELETE FROM undo_steps WHERE undone = 1').run();
		db.prepare(
			`DELETE FROM undo_steps WHERE id NOT IN (SELECT id FROM undo_steps ORDER BY id DESC LIMIT ?)`
		).run(KEEP_STEPS);
	})();
}

/** Whether a step is being recorded right now (a page change part way through). */
export function recordingStep(db: DB): boolean {
	return db.prepare('SELECT step_id FROM undo_recording WHERE only = 1').pluck().get() != null;
}

/** Run `fn` as one step (for code outside a web request, and for tests). */
export function recordStep<T>(db: DB, label: string, fn: () => T): T {
	const id = beginStep(db, label);
	try {
		return fn();
	} finally {
		endStep(db, id);
	}
}

/** "Amazon −$15.11", "Groceries" or "3 transactions": what a step was about. */
function subjectOf(db: DB, stepId: number): string | null {
	const rows = db
		.prepare('SELECT tbl, op, old, new FROM undo_changes WHERE step_id = ? ORDER BY id')
		.all(stepId) as { tbl: string; op: string; old: string | null; new: string | null }[];
	const val = (r: (typeof rows)[number]) =>
		JSON.parse((r.new ?? r.old)!) as Record<string, unknown>;
	// Tagging: the transaction (or how many) and the tag; managing a tag: the tag.
	const tagRow = rows.find((r) => r.tbl === 'tags');
	const links = rows.filter((r) => r.tbl === 'transaction_tags');
	// Only when tagging is what the step did: a deleted transaction takes its links with it,
	// and an import or a rule can tag rows as it goes; those are named as usual.
	const aboutTags = !rows.some((r) => r.tbl === 'transactions' || r.tbl === 'payee_rules');
	if (aboutTags && links.length && (!tagRow || tagRow.op === 'insert')) {
		const tagId = val(links[0]).tag_id;
		const tag = tagRow
			? val(tagRow).name
			: db.prepare('SELECT name FROM tags WHERE id = ?').pluck().get(tagId);
		const ids = new Set(links.map((r) => val(r).transaction_id));
		if (ids.size > 1) return `(${ids.size} transactions) #${tag}`;
		const t = db.prepare('SELECT payee, amount FROM transactions WHERE id = ?').get([...ids][0]) as
			{ payee: string; amount: number } | undefined;
		return t ? `${t.payee || 'transaction'} ${formatMoney(t.amount)} #${tag}` : `#${tag}`;
	}
	// Adding an account: the account, not its starting balance.
	const added = rows.find((r) => r.tbl === 'accounts' && r.op === 'insert');
	if (added) return String(val(added).name);
	const rule = rows.find((r) => r.tbl === 'payee_rules');
	if (rule) return String(val(rule).payee);
	if (aboutTags && tagRow) return `#${val(tagRow).name}`;
	const txns = new Map<unknown, Record<string, unknown>>();
	for (const r of rows)
		if (r.tbl === 'transactions' || r.tbl === 'scheduled_transactions')
			txns.set(`${r.tbl}:${val(r).id}`, val(r));
	if (txns.size === 1) {
		const t = [...txns.values()][0];
		const name =
			t.payee ||
			(t.transfer_account_id
				? `transfer to ${db.prepare('SELECT name FROM accounts WHERE id = ?').pluck().get(t.transfer_account_id) ?? 'an account'}`
				: 'transaction');
		return `${name} ${formatMoney(t.amount as number)}`;
	}
	if (txns.size > 1) return `(${txns.size} transactions)`;
	const categoryOf = (id: unknown) =>
		db.prepare('SELECT name FROM categories WHERE id = ?').pluck().get(id) as string | undefined;
	const cats = new Set<string>();
	for (const r of rows) {
		const v = val(r);
		const name =
			r.tbl === 'categories'
				? (v.name as string)
				: 'category_id' in v
					? categoryOf(v.category_id)
					: undefined;
		if (name && name !== 'Ready to Assign') cats.add(name);
	}
	if (cats.size === 1) return [...cats][0];
	if (cats.size > 1) return `(${cats.size} categories)`;
	return null;
}

function apply(db: DB, steps: number[], direction: 'undo' | 'redo') {
	const info = new Map(tables(db).map((t) => [t.name, t]));
	db.pragma('defer_foreign_keys = ON');
	for (const stepId of steps) {
		const changes = db
			.prepare(
				`SELECT tbl, op, row_id, old, new FROM undo_changes WHERE step_id = ? ORDER BY id ${direction === 'undo' ? 'DESC' : 'ASC'}`
			)
			.all(stepId) as {
			tbl: string;
			op: string;
			row_id: number;
			old: string | null;
			new: string | null;
		}[];
		for (const c of changes) {
			const t = info.get(c.tbl);
			if (!t) continue;
			const put = (json: string) => {
				const v = JSON.parse(json) as Record<string, unknown>;
				const cols = t.columns.filter((col) => col in v);
				const names = [...(t.idIsRowid ? [] : ['rowid']), ...cols.map(q)];
				db.prepare(
					`INSERT INTO ${q(t.name)} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`
				).run(...(t.idIsRowid ? [] : [c.row_id]), ...cols.map((col) => v[col] as never));
			};
			const set = (json: string) => {
				const v = JSON.parse(json) as Record<string, unknown>;
				const cols = t.columns.filter((col) => col in v);
				db.prepare(
					`UPDATE ${q(t.name)} SET ${cols.map((col) => `${q(col)} = ?`).join(', ')} WHERE rowid = ?`
				).run(...cols.map((col) => v[col] as never), c.row_id);
			};
			const remove = () => db.prepare(`DELETE FROM ${q(t.name)} WHERE rowid = ?`).run(c.row_id);
			if (direction === 'undo') {
				if (c.op === 'insert') remove();
				else if (c.op === 'delete') put(c.old!);
				else set(c.old!);
			} else {
				if (c.op === 'insert') put(c.new!);
				else if (c.op === 'delete') remove();
				else set(c.new!);
			}
		}
		db.prepare('UPDATE undo_steps SET undone = ? WHERE id = ?').run(
			direction === 'undo' ? 1 : 0,
			stepId
		);
	}
}

export class NothingToUndo extends Error {}

/** Undo the latest step. Returns its label. */
export function undo(db: DB): string {
	return db.transaction(() => {
		const s = db
			.prepare('SELECT id, label FROM undo_steps WHERE undone = 0 ORDER BY id DESC LIMIT 1')
			.get() as { id: number; label: string } | undefined;
		if (!s) throw new NothingToUndo('Nothing to undo.');
		apply(db, [s.id], 'undo');
		return s.label;
	})();
}

/** Redo the step undone most recently. Returns its label. */
export function redo(db: DB): string {
	return db.transaction(() => {
		const s = db
			.prepare('SELECT id, label FROM undo_steps WHERE undone = 1 ORDER BY id LIMIT 1')
			.get() as { id: number; label: string } | undefined;
		if (!s) throw new NothingToUndo('Nothing to redo.');
		apply(db, [s.id], 'redo');
		return s.label;
	})();
}

/** What the Undo and Redo buttons would do now. */
export function undoState(db: DB): {
	undo: string | null;
	redo: string | null;
	/** The latest step's number, so the page can tell a new change has been made. */
	lastId: number | null;
} {
	const label = (sql: string) => (db.prepare(sql).pluck().get() as string | undefined) ?? null;
	return {
		lastId: (db.prepare('SELECT MAX(id) FROM undo_steps').pluck().get() as number | null) ?? null,
		undo: label('SELECT label FROM undo_steps WHERE undone = 0 ORDER BY id DESC LIMIT 1'),
		redo: label('SELECT label FROM undo_steps WHERE undone = 1 ORDER BY id LIMIT 1')
	};
}

/** Names for page actions, for the Undo button: "Undo: Approve Amazon −$15.11". */
const ACTION_LABELS: Record<string, string> = {
	order: 'Reorder accounts',
	schedule: 'Save scheduled transaction',
	addTransaction: 'Add',
	reconcile: 'Reconcile',
	scheduleOk: 'Confirm scheduled transaction',
	scheduleDelete: 'Delete scheduled transaction',
	approve: 'Approve',
	approveReady: 'Approve all ready',
	edit: 'Change',
	split: 'Change the share of',
	lines: 'Split',
	transfer: 'Make a transfer:',
	untransfer: 'Not a transfer:',
	duplicate: 'Duplicate check:',
	upload: 'Import',
	dismiss: 'Dismiss import results',
	start: 'Start the budget',
	move: 'Move money:',
	autoAssign: 'Auto-assign',
	healthFix: 'Fix from the health check',
	healthDismiss: 'Leave it as it is',
	categoryNote: 'Note on',
	monthNote: 'Month note',
	target: 'Target for',
	catSave: 'Change category',
	catAdd: 'Add category',
	catHide: 'Hide or show',
	catOrder: 'Reorder',
	catDelete: 'Delete category',
	catIcon: 'Icon for',
	groupIcon: 'Group icon',
	groupSave: 'Rename group',
	groupAdd: 'Add group',
	groupHide: 'Hide or show group',
	groupOrder: 'Reorder group',
	addStatement: 'Add statement',
	removeStatement: 'Remove statement',
	statementDay: 'Statement day',
	partnerStart: "Partner's starting balance",
	settleUp: 'Settle up',
	release: 'Release pot money',
	loanSetup: 'Set up loan payments',
	closeAccount: 'Close account',
	updateBalance: 'Update balance',
	arrange: 'Arrange net worth',
	saveGroup: 'Change net worth group',
	addGroup: 'Add net worth group',
	moveGroup: 'Reorder net worth group',
	leaveOutLabel: 'Name the second total',
	linkHistory: 'Link old history to accounts',
	reopenAccount: 'Reopen account',
	lenderBalance: 'Enter',
	loanLimits: 'Prepayment limits',
	potPrompt: 'Pot reminder',
	icon: 'Account icon',
	subscriptionMark: 'Mark as subscription',
	subscriptionUnmark: 'Unmark subscription',
	tagAdd: 'Tag',
	tagRemove: 'Remove tag from',
	tagMany: 'Tag transactions',
	untagMany: 'Remove tag from transactions',
	renameTag: 'Rename tag',
	mergeTag: 'Merge tags',
	deleteTag: 'Delete tag'
};

/** The label for a request to `path` running page action `action`. */
export function actionLabel(path: string, action: string): string {
	if (path === '/accounts/new') return 'Add account';
	if (action === 'assign') return path === '/' ? 'Import into an account' : 'Assign';
	if (path === '/settings/bank' || action === 'fetchBank')
		return (
			{
				connect: 'Connect to SimpleFIN',
				fetchBank: 'Fetched from SimpleFIN',
				link: 'Link a SimpleFIN account',
				disconnect: 'Disconnect SimpleFIN'
			}[action] ?? 'Bank connection'
		);
	if (path === '/insights/subscriptions')
		return (
			{
				schedule: 'Schedule a subscription',
				hide: 'Not a subscription',
				show: 'Show a subscription again',
				cancelled: 'Cancelled a subscription',
				unmark: 'Unmark subscription',
				notCancelled: 'Not cancelled after all'
			}[action] ?? 'Subscriptions'
		);
	if (path === '/settings/rules')
		return (
			{ save: 'Save payee rule', delete: 'Delete payee rule', apply: 'Apply payee rule' }[action] ??
			'Payee rule'
		);
	return (
		ACTION_LABELS[action] ?? action.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())
	);
}
