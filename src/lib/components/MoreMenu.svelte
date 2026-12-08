<script lang="ts">
	/** A "⋯" button with a short menu, for actions used rarely (or that are hard to take back). */
	interface Item {
		label: string;
		onclick: () => void;
		/** Shown in red: closing, deleting. */
		danger?: boolean;
	}
	let { items, label = 'More actions' }: { items: Item[]; label?: string } = $props();

	let open = $state(false);
	let root: HTMLDivElement | undefined = $state();

	function outside(e: MouseEvent) {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}
	function key(e: KeyboardEvent) {
		if (open && e.key === 'Escape') open = false;
	}
</script>

<svelte:window onclick={outside} onkeydown={key} />

<div class="more" bind:this={root}>
	<button
		type="button"
		class="dots"
		aria-label={label}
		aria-haspopup="menu"
		aria-expanded={open}
		onclick={() => (open = !open)}
	>
		<svg viewBox="0 0 24 24" aria-hidden="true"
			><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle
				cx="19"
				cy="12"
				r="1.8"
			/></svg
		>
	</button>
	{#if open}
		<div class="menu" role="menu">
			{#each items as item (item.label)}
				<button
					type="button"
					role="menuitem"
					class:danger={item.danger}
					onclick={() => {
						open = false;
						item.onclick();
					}}>{item.label}</button
				>
			{/each}
		</div>
	{/if}
</div>

<style>
	.more {
		position: relative;
	}
	.dots {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		padding: 0;
		color: var(--text-2);
		background: none;
		border: 1px solid transparent;
		border-radius: 8px;
		cursor: pointer;
	}
	.dots:hover,
	.dots[aria-expanded='true'] {
		color: var(--text);
		background: var(--surface-2);
		border-color: var(--line);
	}
	svg {
		width: 18px;
		height: 18px;
		fill: currentColor;
	}
	.menu {
		position: absolute;
		right: 0;
		top: calc(100% + 4px);
		z-index: 20;
		min-width: 180px;
		display: grid;
		padding: 4px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
	}
	.menu button {
		font: inherit;
		font-size: 0.92rem;
		text-align: left;
		color: var(--text);
		background: none;
		border: none;
		border-radius: 6px;
		padding: 7px 10px;
		cursor: pointer;
	}
	.menu button:hover {
		background: var(--surface-2);
	}
	.menu button.danger {
		color: var(--negative);
	}
</style>
