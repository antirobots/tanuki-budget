/** The help page: every contents link has a section, and nothing is listed twice. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const page = readFileSync(new URL('./+page.svelte', import.meta.url), 'utf8');

describe('help page', () => {
	const listed = [...page.matchAll(/\['([a-z-]+)', '[^']+'\]/g)].map((m) => m[1]);
	const sections = [...page.matchAll(/<section id="([a-z-]+)"/g)].map((m) => m[1]);

	it('has a section for every topic in the contents, in the same order', () => {
		expect(listed.length).toBeGreaterThan(8);
		expect(sections).toEqual(listed);
	});

	it('uses each id once', () => {
		expect(new Set(sections).size).toBe(sections.length);
	});

	it('is linked from places that point at an existing section', () => {
		const links = ['../signin/+page.svelte', '../setup/+page.svelte'].flatMap((f) =>
			[...readFileSync(new URL(f, import.meta.url), 'utf8').matchAll(/\/help#([a-z-]+)/g)].map(
				(m) => m[1]
			)
		);
		expect(links.length).toBe(2);
		for (const id of links) expect(sections).toContain(id);
	});
});
