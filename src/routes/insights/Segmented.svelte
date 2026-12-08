<script lang="ts">
	/**
	 * The one row of period buttons the Insights tabs share (1 month … All). Each choice is a
	 * link when it changes the address, or a button when the page keeps the choice itself.
	 */
	interface Choice {
		key: string;
		label: string;
		href?: string;
	}
	interface Props {
		choices: Choice[];
		current: string;
		label: string;
		onpick?: (key: string) => void;
	}
	let { choices, current, label, onpick }: Props = $props();

	// When the row is wider than the room it has, it scrolls: fade the edge that has more, and
	// keep the chosen one in view.
	let row: HTMLElement | undefined = $state();
	let width = $state(0);
	let atEnd = $state(true);
	const check = () => {
		if (row) atEnd = row.scrollLeft + row.clientWidth >= row.scrollWidth - 2;
	};
	$effect(() => {
		void width;
		void current;
		const on = row?.querySelector<HTMLElement>('[aria-current], [aria-pressed="true"]');
		// Sideways only: scrollIntoView would also move the page.
		if (row && on && on.offsetLeft + on.offsetWidth > row.scrollLeft + row.clientWidth)
			row.scrollLeft = on.offsetLeft + on.offsetWidth - row.clientWidth + 8;
		check();
	});
</script>

<span
	class="seg"
	class:more={!atEnd}
	role="group"
	aria-label={label}
	bind:this={row}
	bind:clientWidth={width}
	onscroll={check}
>
	{#each choices as c (c.key)}
		{#if c.href !== undefined}
			<a
				href={c.href}
				aria-current={current === c.key ? 'true' : undefined}
				data-sveltekit-reset="false"
				data-sveltekit-noscroll>{c.label}</a
			>
		{:else}
			<button type="button" aria-pressed={current === c.key} onclick={() => onpick?.(c.key)}
				>{c.label}</button
			>
		{/if}
	{/each}
</span>

<style>
	.seg {
		position: relative; /* buttons' offsetLeft is measured from the row */
		display: inline-flex;
		max-width: 100%;
		overflow-x: auto;
		scrollbar-width: none;
		background: var(--surface-2);
		border-radius: 8px;
		padding: 2px;
		gap: 1px;
	}
	.seg.more {
		mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent);
	}
	a,
	button {
		flex: none;
		padding: 4px 10px;
		border: none;
		border-radius: 6px;
		background: none;
		font: inherit;
		font-size: 0.85rem;
		line-height: 1.4;
		color: var(--text-2);
		text-decoration: none;
		cursor: pointer;
		white-space: nowrap;
	}
	a:hover,
	button:hover {
		color: var(--text);
	}
	a:focus-visible,
	button:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}
	[aria-current='true'],
	[aria-pressed='true'] {
		background: var(--surface);
		color: var(--text);
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
	}
	@media (pointer: coarse) {
		a,
		button {
			padding: 7px 12px;
		}
	}
</style>
