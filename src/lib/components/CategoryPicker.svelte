<script lang="ts" module>
	export interface PickerGroup {
		name: string;
		icon?: string | null;
		categories: { id: number; name: string; icon?: string | null }[];
	}
</script>

<script lang="ts">
	import { tick } from 'svelte';

	interface Props {
		groups: PickerGroup[];
		value: number | null;
		/** Form field to carry the chosen id ('' for none). */
		name?: string;
		label?: string;
		onpick?: (id: number | null) => void;
		/** Other actions at the bottom of the list, e.g. "Split into categories". */
		extras?: { label: string; onclick: () => void }[];
		/** Shown when the chosen category isn't in the list (a hidden one). */
		fallbackName?: string | null;
		/** Plain text until pointed at or focused (for long lists of rows). */
		quiet?: boolean;
	}
	let {
		groups,
		value = $bindable(),
		name,
		label = 'Category',
		onpick,
		extras = [],
		fallbackName = null,
		quiet = false
	}: Props = $props();

	let open = $state(false);
	let query = $state('');
	let active = $state(0);
	let root: HTMLDivElement | undefined = $state();
	let search: HTMLInputElement | undefined = $state();
	let list: HTMLUListElement | undefined = $state();
	/** Open upward when there isn't room below (near the bottom of the window). */
	let up = $state(false);
	/** Tallest the list can be and still fit on screen. */
	let listMax = $state(300);

	const current = $derived.by(() => {
		const c = groups.flatMap((g) => g.categories).find((c) => c.id === value);
		if (c) return c.icon ? `${c.icon} ${c.name}` : c.name;
		return value !== null ? fallbackName : null;
	});

	/** Every word typed must appear in the category or its group's name. */
	const filtered = $derived.by(() => {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		return groups
			.map((g) => ({
				name: g.name,
				icon: g.icon,
				categories: g.categories.filter((c) => {
					const text = `${c.name} ${g.name}`.toLowerCase();
					return words.every((w) => text.includes(w));
				})
			}))
			.filter((g) => g.categories.length);
	});
	const flat = $derived(filtered.flatMap((g) => g.categories));

	/** The search box, padding and any extra buttons take this much besides the list. */
	const CHROME = 72;
	/** Each extra action below the list (button, gap and line). */
	const EXTRA = 44;

	function place() {
		if (!root) return;
		const r = root.getBoundingClientRect();
		const below = window.innerHeight - r.bottom - 12;
		const above = r.top - 12;
		const need = 300 + CHROME + extras.length * EXTRA;
		up = below < need && above > below;
		listMax = Math.max(120, Math.min(300, (up ? above : below) - CHROME - extras.length * EXTRA));
	}

	async function show() {
		place();
		open = true;
		query = '';
		active = Math.max(
			0,
			flat.findIndex((c) => c.id === value)
		);
		await tick();
		search?.focus();
		scrollToActive();
	}

	function pick(id: number | null) {
		value = id;
		open = false;
		onpick?.(id);
	}

	async function scrollToActive() {
		await tick();
		list?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
	}

	function keydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			if (!flat.length) return;
			active = (active + (e.key === 'ArrowDown' ? 1 : flat.length - 1)) % flat.length;
			scrollToActive();
		} else if (e.key === 'Enter') {
			// Never let Enter submit the surrounding form from here.
			e.preventDefault();
			if (flat[active]) pick(flat[active].id);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			open = false;
		} else if (e.key === 'Tab') open = false;
	}
</script>

<svelte:window
	onpointerdown={(e) => {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}}
/>

<div class="picker" bind:this={root}>
	{#if name}<input type="hidden" {name} value={value ?? ''} />{/if}
	<button
		type="button"
		class="current"
		class:quiet
		class:missing={!current}
		aria-haspopup="listbox"
		aria-expanded={open}
		aria-label="{label}: {current ?? 'none'}"
		title={current ?? undefined}
		onclick={() => (open ? (open = false) : show())}
	>
		<span>{current ?? 'Choose category'}</span>
		<span class="caret" aria-hidden="true">▾</span>
	</button>
	{#if open}
		<div class="pop" class:up>
			<input
				bind:this={search}
				bind:value={query}
				oninput={() => (active = 0)}
				onkeydown={keydown}
				placeholder="Search categories"
				aria-label="Search categories"
				autocomplete="off"
			/>
			<ul role="listbox" bind:this={list} aria-label={label} style="max-height: {listMax}px">
				{#each filtered as g (g.name)}
					<li class="group" role="presentation">{g.icon ? `${g.icon} ` : ''}{g.name}</li>
					{#each g.categories as c (c.id)}
						<!-- The search box above handles the keyboard (arrows and Enter). -->
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<li
							role="option"
							aria-selected={c.id === value}
							class:active={flat[active]?.id === c.id}
							class:chosen={c.id === value}
							onpointerdown={(e) => e.preventDefault()}
							onclick={() => pick(c.id)}
							onpointermove={() => (active = flat.indexOf(c))}
						>
							<span class="icon" aria-hidden="true">{c.icon ?? ''}</span>{c.name}
						</li>
					{/each}
				{:else}
					<li class="none" role="presentation">No category matches “{query}”</li>
				{/each}
			</ul>
			{#each extras as x (x.label)}
				<button
					type="button"
					class="extra"
					onclick={() => {
						open = false;
						x.onclick();
					}}>{x.label}</button
				>
			{/each}
		</div>
	{/if}
</div>

<style>
	.picker {
		position: relative;
		min-width: 0;
	}
	.icon {
		display: inline-block;
		width: 1.5em;
	}
	.current {
		display: flex;
		width: 100%;
		justify-content: space-between;
		align-items: center;
		gap: 6px;
		font: inherit;
		color: var(--text);
		text-align: left;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 5px 8px;
		cursor: pointer;
	}
	.current span:first-child {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.current:hover {
		background: var(--surface-2);
	}
	.current.missing {
		border-color: var(--negative);
		color: var(--negative);
	}
	/* Quiet: reads as text; the box and arrow show when pointed at, focused or open.
	   A missing category keeps its red box, since it needs doing. */
	.current.quiet:not(.missing) {
		background: none;
		border-color: transparent;
	}
	/* Its words line up with the plain text above and below; the box grows to the left. */
	.current.quiet {
		margin-left: -9px;
		width: calc(100% + 9px);
	}
	.current.quiet:not(.missing) .caret {
		opacity: 0;
	}
	.current.quiet:not(.missing):hover,
	.current.quiet:not(.missing):focus-visible,
	.current.quiet[aria-expanded='true'] {
		background: var(--surface);
		border-color: var(--line);
	}
	.current.quiet:hover .caret,
	.current.quiet:focus-visible .caret,
	.current.quiet[aria-expanded='true'] .caret {
		opacity: 1;
	}
	/* Touch screens can't point: keep a faint arrow so it still looks tappable. */
	@media (hover: none) {
		.current.quiet .caret {
			opacity: 0.6;
		}
	}
	.caret {
		color: var(--text-2);
		font-size: 0.8em;
	}
	.pop {
		position: absolute;
		z-index: 20;
		top: calc(100% + 4px);
		right: 0;
		/* Wide enough that the extra actions fit on one line each. */
		width: max(100%, 320px);
		max-width: calc(100vw - 32px);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.15);
		padding: 6px;
	}
	.pop.up {
		top: auto;
		bottom: calc(100% + 4px);
	}
	.pop input {
		width: 100%;
		box-sizing: border-box;
		font: inherit;
		color: var(--text);
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 8px;
	}
	ul {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
		max-height: 300px;
		overflow-y: auto;
	}
	li {
		padding: 5px 8px;
		border-radius: 4px;
	}
	.group {
		/* Sentence case, like the rest of the app. */
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-2);
		padding-top: 8px;
	}
	[role='option'] {
		cursor: pointer;
	}
	.active {
		background: var(--surface-2);
	}
	.chosen {
		color: var(--accent);
		font-weight: 600;
	}
	.none {
		color: var(--text-2);
	}
	.extra {
		display: block;
		width: 100%;
		margin-top: 6px;
		font: inherit;
		color: var(--accent);
		text-align: left;
		background: none;
		border: none;
		border-top: 1px solid var(--line);
		padding: 8px;
		cursor: pointer;
	}
	.extra:hover {
		background: var(--surface-2);
	}
</style>
