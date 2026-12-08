/** How Tanuki looks: light or dark, and the font. Safe for the browser (no server code). */

/** "Same as this device" uses Alucard or Dracula. Colours for each are in app.css. */
export const THEMES = {
	system: {
		label: 'Same as this device',
		note: 'Alucard, or Dracula when this device is in dark mode'
	},
	light: { label: 'Alucard', note: 'Light' },
	solarized: { label: 'Solarized', note: 'Light' },
	latte: { label: 'Catppuccin Latte', note: 'Light' },
	dark: { label: 'Dracula', note: 'Dark' },
	everforest: { label: 'Everforest', note: 'Dark' },
	gruvbox: { label: 'Gruvbox', note: 'Dark' }
} as const;
export type Theme = keyof typeof THEMES;

/** Each font is bundled with the app (no font is fetched from elsewhere). */
export const FONTS = {
	figtree: { label: 'Figtree', family: "'Figtree Variable'" },
	geist: { label: 'Geist', family: "'Geist Variable'" },
	inter: { label: 'Inter', family: "'Inter Variable'" },
	plex: { label: 'IBM Plex Sans', family: "'IBM Plex Sans Variable'" },
	noto: { label: 'Noto Sans', family: "'Noto Sans Variable'" },
	system: { label: "This device's own", family: 'system-ui' }
} as const;
export type FontKey = keyof typeof FONTS;

export interface Appearance {
	theme: Theme;
	font: FontKey;
}

export const DEFAULT_APPEARANCE: Appearance = { theme: 'system', font: 'figtree' };

export const isTheme = (v: unknown): v is Theme => typeof v === 'string' && v in THEMES;
export const isFont = (v: unknown): v is FontKey => typeof v === 'string' && v in FONTS;
