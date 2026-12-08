<script lang="ts">
	import { act } from '#lib/forms.ts';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { tick } from 'svelte';
	import AccountIconView from '#lib/components/AccountIcon.svelte';
	import EmojiPicker from '#lib/components/EmojiPicker.svelte';
	import type { AccountIcon } from '#lib/server/queries.ts';

	interface Props {
		icon: AccountIcon | null;
		kind: string;
		name: string;
		submit: SubmitFunction;
	}
	let { icon, kind, name, submit }: Props = $props();

	let open = $state(false);
	let tab: 'emoji' | 'badge' | 'image' = $state('emoji');
	let letters = $state('');
	let color = $state('#005daa');
	let emoji = $state('');
	let emojiForm: HTMLFormElement | undefined = $state();
	let root: HTMLDivElement | undefined = $state();

	/** A few strong colours to start from; any colour can be picked. */
	const SWATCHES = [
		'#005daa',
		'#c41f3e',
		'#1d1c1a',
		'#2f6b4f',
		'#f2a900',
		'#6d3fa0',
		'#e4572e',
		'#0097a7'
	];

	function show() {
		open = true;
		tab = icon?.kind ?? 'emoji';
		letters =
			icon?.kind === 'badge'
				? icon.letters
				: name
						.replace(/[^A-Za-z]/g, '')
						.slice(0, 2)
						.toUpperCase();
		color = icon?.kind === 'badge' ? icon.color : '#005daa';
	}

	const close: SubmitFunction = (input) => {
		const after = submit(input);
		return async (opts) => {
			if (typeof after === 'function') await after(opts);
			else opts.update({ reset: false });
			if (opts.result.type === 'success') open = false;
		};
	};
</script>

<svelte:window
	onpointerdown={(e) => {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}}
/>

<div class="icon-editor" bind:this={root}>
	<button
		type="button"
		class="current"
		title="Change the icon"
		aria-label="Change the icon for {name}"
		onclick={() => (open ? (open = false) : show())}
	>
		<AccountIconView {icon} {kind} size="2.4rem" />
	</button>
	{#if open}
		<div class="pop" role="dialog" aria-label="Account icon">
			<div class="tabs" role="tablist">
				<button
					type="button"
					role="tab"
					aria-selected={tab === 'emoji'}
					onclick={() => (tab = 'emoji')}>Emoji</button
				>
				<button
					type="button"
					role="tab"
					aria-selected={tab === 'badge'}
					onclick={() => (tab = 'badge')}>Letters</button
				>
				<button
					type="button"
					role="tab"
					aria-selected={tab === 'image'}
					onclick={() => (tab = 'image')}>Picture</button
				>
			</div>

			{#if tab === 'emoji'}
				<form method="POST" action={act('icon')} use:enhance={close} bind:this={emojiForm}>
					<input type="hidden" name="kind" value="emoji" />
					<input type="hidden" name="emoji" value={emoji} />
					<p class="hint">Pick an emoji:</p>
					<EmojiPicker
						value={icon?.kind === 'emoji' ? icon.emoji : null}
						onpick={async (e) => {
							if (!e) return;
							emoji = e;
							await tick();
							emojiForm?.requestSubmit();
						}}
					/>
				</form>
			{:else if tab === 'badge'}
				<form method="POST" action={act('icon')} use:enhance={close} class="badge-form">
					<input type="hidden" name="kind" value="badge" />
					<div class="preview">
						<AccountIconView
							icon={{ kind: 'badge', letters: letters || '?', color }}
							{kind}
							size="3rem"
						/>
					</div>
					<label>
						<span>Letters</span>
						<input name="letters" bind:value={letters} maxlength="3" required />
					</label>
					<div class="swatches">
						{#each SWATCHES as s (s)}
							<button
								type="button"
								class="swatch"
								class:chosen={s === color}
								style="background: {s}"
								aria-label="Colour {s}"
								onclick={() => (color = s)}
							></button>
						{/each}
						<input type="color" name="color" bind:value={color} aria-label="Any colour" />
					</div>
					<button class="primary">Use these letters</button>
				</form>
			{:else}
				<form method="POST" action={act('icon')} use:enhance={close} enctype="multipart/form-data">
					<input type="hidden" name="kind" value="image" />
					<p class="hint">
						A small square picture works best (PNG, JPEG, WebP, GIF or SVG, under 300 KB).
					</p>
					<input
						type="file"
						name="image"
						accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
						required
					/>
					<button class="primary">Use this picture</button>
				</form>
			{/if}

			{#if icon}
				<form method="POST" action={act('icon')} use:enhance={close} class="remove">
					<input type="hidden" name="kind" value="none" />
					<button>Remove icon</button>
				</form>
			{/if}
		</div>
	{/if}
</div>

<style>
	.icon-editor {
		position: relative;
		display: inline-block;
	}
	.current {
		display: grid;
		place-items: center;
		border: 1px solid transparent;
		border-radius: 12px;
		background: none;
		padding: 4px;
		cursor: pointer;
	}
	.current:hover {
		border-color: var(--line);
		background: var(--surface);
	}
	.pop {
		position: absolute;
		z-index: 40;
		top: calc(100% + 4px);
		left: 0;
		width: 320px;
		max-width: calc(100vw - 32px);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.2);
		padding: 10px;
		display: grid;
		gap: 10px;
	}
	button,
	input {
		font: inherit;
		color: var(--text);
	}
	button {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 12px;
		cursor: pointer;
	}
	.primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--surface);
	}
	.tabs {
		display: flex;
		gap: 4px;
		background: var(--surface-2);
		border-radius: 8px;
		padding: 3px;
	}
	.tabs button {
		flex: 1;
		border: none;
		background: none;
		padding: 5px 8px;
	}
	.tabs button[aria-selected='true'] {
		background: var(--surface);
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
	}
	.hint {
		margin: 0 0 6px;
		font-size: 0.85rem;
		color: var(--text-2);
	}
	form {
		display: grid;
		gap: 8px;
	}
	.badge-form label {
		display: grid;
		grid-template-columns: 70px 1fr;
		align-items: center;
		gap: 8px;
	}
	.badge-form label span {
		font-size: 0.85rem;
		color: var(--text-2);
	}
	input:not([type='color']):not([type='file']) {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--bg);
		padding: 5px 8px;
	}
	.preview {
		display: flex;
		justify-content: center;
	}
	.swatches {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	.swatch {
		width: 26px;
		height: 26px;
		padding: 0;
		border-radius: 50%;
		border: 2px solid transparent;
	}
	.swatch.chosen {
		border-color: var(--text);
	}
	input[type='color'] {
		width: 34px;
		height: 30px;
		padding: 0;
		border: none;
		background: none;
	}
	.remove {
		border-top: 1px solid var(--line);
		padding-top: 8px;
	}
</style>
