/**
 * Data changes that go with a schema migration but need code, run once right after the
 * migration of the same name.
 */
import type { DB } from './index.ts';
import { ensurePotCategories, sharePotBills, takePotMoneyOutOfStart } from '../pot.ts';

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** '🛒 Groceries' → { icon: '🛒', name: 'Groceries' }; null when it doesn't start with one. */
export function leadingEmoji(text: string): { icon: string; name: string } | null {
	const first = graphemes.segment(text)[Symbol.iterator]().next().value?.segment;
	if (!first || !/\p{Extended_Pictographic}/u.test(first)) return null;
	const name = text.slice(first.length).trim();
	return name ? { icon: first, name } : null;
}

/** Names that began with an emoji give it to the new icon field (unless that would clash). */
export function moveEmojisIntoIcons(db: DB) {
	for (const g of db.prepare('SELECT id, name FROM category_groups').all() as {
		id: number;
		name: string;
	}[]) {
		const split = leadingEmoji(g.name);
		if (!split) continue;
		const taken = db
			.prepare('SELECT 1 FROM category_groups WHERE name = ? AND id <> ?')
			.get(split.name, g.id);
		if (!taken)
			db.prepare('UPDATE category_groups SET name = ?, icon = ? WHERE id = ?').run(
				split.name,
				split.icon,
				g.id
			);
	}
	for (const c of db.prepare('SELECT id, group_id, name FROM categories').all() as {
		id: number;
		group_id: number;
		name: string;
	}[]) {
		const split = leadingEmoji(c.name);
		if (!split) continue;
		const taken = db
			.prepare('SELECT 1 FROM categories WHERE group_id = ? AND name = ? AND id <> ?')
			.get(c.group_id, split.name, c.id);
		if (!taken)
			db.prepare('UPDATE categories SET name = ?, icon = ? WHERE id = ?').run(
				split.name,
				split.icon,
				c.id
			);
	}
}

export const DATA_STEPS: Record<string, (db: DB) => void> = {
	'008_icons.sql': moveEmojisIntoIcons,
	// Shared pots (D4): each pot gets its category, its bills charge your share, and what
	// was in it when the budget started leaves Ready to Assign.
	'011_pots.sql': (db) => {
		ensurePotCategories(db);
		sharePotBills(db);
		takePotMoneyOutOfStart(db);
	}
};
