/**
 * Repairs category names damaged in the YNAB export. Broken emoji show up as U+FFFD.
 * Names are matched on their letters and digits only ("skeleton"); the most common
 * undamaged spelling wins. If every spelling is damaged, the junk is stripped.
 */

const REPLACEMENT = '�';

export function skeleton(name: string): string {
	return name
		.replace(/[^\p{L}\p{N} ]/gu, '')
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase();
}

/** Strip U+FFFD plus orphaned emoji pieces (skin tones, joiners, variation selectors) it leaves behind. */
export function stripDamage(name: string): string {
	return name
		.replaceAll(REPLACEMENT, '')
		.replace(/^[\u{1F3FB}-\u{1F3FF}‍️]+/u, '')
		.replace(/‍(?=[\u{1F3FB}-\u{1F3FF}‍\s]|$)/gu, '')
		.trim();
}

export class NameRepairer {
	private best = new Map<string, Map<string, number>>();

	add(name: string) {
		if (!name) return;
		const key = skeleton(name);
		const variants = this.best.get(key) ?? new Map<string, number>();
		variants.set(name, (variants.get(name) ?? 0) + 1);
		this.best.set(key, variants);
	}

	/** Returns the repaired name and whether repair was needed. */
	repair(name: string): { name: string; repaired: boolean } {
		// Undamaged names are never changed, even if a similar-looking name exists.
		if (!name || !name.includes(REPLACEMENT)) return { name, repaired: false };
		const variants = this.best.get(skeleton(name));
		const clean = [...(variants ?? [])]
			.filter(([v]) => !v.includes(REPLACEMENT))
			.sort((a, b) => b[1] - a[1]);
		if (clean.length) return { name: clean[0][0], repaired: true };
		return { name: stripDamage(name), repaired: true };
	}
}
