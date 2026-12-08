/** The appearance settings, kept with the app's other settings so every device gets them. */
import type { DB } from './db/index.ts';
import { DEFAULT_APPEARANCE, isFont, isTheme, type Appearance } from '#lib/appearance.ts';

const read = (db: DB, key: string) =>
	db.prepare(`SELECT value FROM settings WHERE key = ?`).pluck().get(key) as string | undefined;

export function getAppearance(db: DB): Appearance {
	const theme = read(db, 'appearance_theme');
	const font = read(db, 'appearance_font');
	return {
		theme: isTheme(theme) ? theme : DEFAULT_APPEARANCE.theme,
		font: isFont(font) ? font : DEFAULT_APPEARANCE.font
	};
}

/** Saves what's given; anything not recognised is ignored. */
export function setAppearance(db: DB, changes: { theme?: unknown; font?: unknown }) {
	const save = db.prepare(
		`INSERT INTO settings (key, value) VALUES (?, ?)
		 ON CONFLICT (key) DO UPDATE SET value = excluded.value`
	);
	if (isTheme(changes.theme)) save.run('appearance_theme', changes.theme);
	if (isFont(changes.font)) save.run('appearance_font', changes.font);
}
