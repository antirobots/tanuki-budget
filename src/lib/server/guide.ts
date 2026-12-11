/**
 * The "Get started" card (DESIGN.md, "First-run guide"): four first steps for a new
 * install, each ticking itself off as it is done. It exists only where first-run setup
 * turned it on (`settings.guide`), so an install with history never shows it.
 */
import type { DB } from './db/index.ts';

export interface GuideStep {
	key: 'accounts' | 'categories' | 'assign' | 'transactions';
	title: string;
	/** What to do, in a sentence. */
	text: string;
	href: string;
	done: boolean;
}

export interface GuideState {
	/** False once hidden: the card is gone until Settings shows it again. */
	visible: boolean;
	steps: GuideStep[];
	allDone: boolean;
}

const read = (db: DB, key: string) =>
	db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(key) as string | undefined;

const save = (db: DB, key: string, value: string) =>
	db
		.prepare(
			`INSERT INTO settings (key, value) VALUES (?, ?)
			 ON CONFLICT (key) DO UPDATE SET value = excluded.value`
		)
		.run(key, value);

const has = (db: DB, sql: string) => db.prepare(sql).pluck().get() !== undefined;

/** The guide's state, or null on an install that doesn't have one. */
export function guideState(db: DB): GuideState | null {
	if (read(db, 'guide') !== 'on') return null;
	const steps: GuideStep[] = [
		{
			key: 'accounts',
			title: 'Add your accounts',
			text: 'Checking, savings, cards, loans: each with its balance today.',
			href: '/accounts/new',
			done: has(db, 'SELECT 1 FROM accounts WHERE closed = 0 LIMIT 1')
		},
		{
			key: 'categories',
			title: 'Look over your categories',
			text: 'A starter list is ready. Rename, hide or add what suits you.',
			href: '/budget',
			done: read(db, 'guide_categories') === '1'
		},
		{
			key: 'assign',
			title: 'Give your money a job',
			text: 'Assign what is in Ready to Assign to your categories.',
			href: '/budget',
			done: has(db, 'SELECT 1 FROM budget_assignments WHERE amount <> 0 LIMIT 1')
		},
		{
			key: 'transactions',
			title: 'Bring in transactions',
			text: 'Drop in a file from your bank, or add one by hand on an account page.',
			href: '/',
			done: has(
				db,
				`SELECT 1 FROM transactions WHERE kind NOT IN ('opening', 'adjustment') LIMIT 1`
			)
		}
	];
	return {
		visible: read(db, 'guide_hidden') !== '1',
		steps,
		allDone: steps.every((s) => s.done)
	};
}

/** Hide the card, or show it again. */
export function hideGuide(db: DB, hidden: boolean) {
	save(db, 'guide_hidden', hidden ? '1' : '0');
}

/** "My categories look right": ticks the second step. */
export function categoriesLookRight(db: DB) {
	save(db, 'guide_categories', '1');
}
