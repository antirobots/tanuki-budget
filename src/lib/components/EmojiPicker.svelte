<script lang="ts">
	import { tick } from 'svelte';
	import { EMOJI_THEMES, isEmoji } from './emojis.ts';

	interface Props {
		value: string | null;
		onpick: (emoji: string | null) => void;
		label?: string;
	}
	let { value, onpick, label = 'Icon' }: Props = $props();

	let open = $state(false);
	let query = $state('');
	let typedEmoji = $state('');
	let root: HTMLDivElement | undefined = $state();
	let search: HTMLInputElement | undefined = $state();

	const themes = $derived.by(() => {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		if (!words.length) return EMOJI_THEMES;
		return EMOJI_THEMES.map((t) => ({
			...t,
			emojis: t.emojis.filter(([, w]) => words.every((q) => w.includes(q)))
		})).filter((t) => t.emojis.length);
	});

	async function show() {
		open = true;
		query = '';
		typedEmoji = '';
		await tick();
		search?.focus();
	}

	function pick(emoji: string | null) {
		open = false;
		onpick(emoji);
	}
</script>

<svelte:window
	onpointerdown={(e) => {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}}
	onkeydown={(e) => {
		if (open && e.key === 'Escape') {
			e.stopPropagation();
			open = false;
		}
	}}
/>

<div class="emoji-picker" bind:this={root}>
	<button
		type="button"
		class="current"
		class:empty={!value}
		aria-label="{label}: {value ?? 'none'}. Change"
		aria-expanded={open}
		onclick={() => (open ? (open = false) : show())}>{value ?? '＋'}</button
	>
	{#if open}
		<div class="pop" role="dialog" aria-label="Choose an icon">
			<input
				bind:this={search}
				bind:value={query}
				placeholder="Search: car, food, home…"
				aria-label="Search icons"
				onkeydown={(e) => {
					if (e.key === 'Enter') e.preventDefault();
				}}
			/>
			<div class="themes">
				{#each themes as t (t.name)}
					<div class="theme">{t.name}</div>
					<div class="grid">
						{#each t.emojis as [emoji, words] (emoji)}
							<button
								type="button"
								class="emoji"
								class:chosen={emoji === value}
								title={words}
								onclick={() => pick(emoji)}>{emoji}</button
							>
						{/each}
					</div>
				{:else}
					<p class="none">Nothing matches “{query}”. Paste any emoji below.</p>
				{/each}
			</div>
			<div class="own">
				<input
					bind:value={typedEmoji}
					placeholder="Or paste any emoji"
					aria-label="Any emoji"
					maxlength="16"
					onkeydown={(e) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							if (isEmoji(typedEmoji)) pick(typedEmoji.trim());
						}
					}}
				/>
				<button
					type="button"
					disabled={!isEmoji(typedEmoji)}
					onclick={() => pick(typedEmoji.trim())}>Use</button
				>
				{#if value}<button type="button" onclick={() => pick(null)}>No icon</button>{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.emoji-picker {
		position: relative;
		display: inline-block;
	}
	.current {
		display: inline-grid;
		place-items: center;
		width: 2.2em;
		height: 2.2em;
		padding: 0;
		font-size: 1.2rem;
		line-height: 1;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--surface);
		cursor: pointer;
	}
	.current.empty {
		color: var(--text-2);
		font-size: 1rem;
	}
	.pop {
		position: absolute;
		z-index: 40;
		top: calc(100% + 4px);
		left: 0;
		width: 330px;
		max-width: calc(100vw - 32px);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.2);
		padding: 8px;
	}
	input {
		width: 100%;
		box-sizing: border-box;
		font: inherit;
		color: var(--text);
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 8px;
	}
	.themes {
		max-height: 280px;
		overflow-y: auto;
		margin: 6px 0;
	}
	.theme {
		/* Sentence case, like the rest of the app. */
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-2);
		padding: 6px 2px 2px;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(8, 1fr);
		gap: 2px;
	}
	.emoji {
		font-size: 1.35rem;
		line-height: 1;
		padding: 5px 0;
		border: none;
		border-radius: 6px;
		background: none;
		cursor: pointer;
	}
	.emoji:hover,
	.emoji.chosen {
		background: var(--surface-2);
	}
	.none {
		color: var(--text-2);
		font-size: 0.9rem;
	}
	.own {
		display: flex;
		gap: 6px;
		border-top: 1px solid var(--line);
		padding-top: 8px;
	}
	.own button {
		white-space: nowrap;
	}
</style>
