<script lang="ts">
	/**
	 * Tag (or untag) the transactions ticked on a list: shown while any are ticked.
	 * Posts to the page's tagMany / untagMany actions (tagActions).
	 */
	import { enhance, type SubmitFunction } from '$app/forms';
	import { act } from '#lib/forms.ts';
	import type { Tag } from '#lib/server/tags.ts';

	interface Props {
		selected: number[];
		allTags: Tag[];
		/** Tags on the ticked transactions, offered for removing. */
		onThem: Tag[];
		onclear: () => void;
	}
	let { selected, allTags, onThem, onclear }: Props = $props();

	let name = $state('');
	let removing: string = $state('');
	let busy = $state(false);
	let problem: string | null = $state(null);

	const n = $derived(selected.length);
	const plural = $derived(n === 1 ? 'transaction' : 'transactions');

	const done: SubmitFunction = () => {
		busy = true;
		problem = null;
		return async ({ result, update }) => {
			busy = false;
			if (result.type === 'failure') {
				problem = (result.data?.message as string) ?? 'That didn’t work.';
				return;
			}
			await update({ reset: false });
			name = '';
			removing = '';
			onclear();
		};
	};
</script>

<form class="tagbar" method="POST" use:enhance={done}>
	{#each selected as id (id)}<input type="hidden" name="ids" value={id} />{/each}
	<strong>{n} {plural} ticked</strong>
	<span class="group">
		<input
			name="tag"
			bind:value={name}
			list="tagbar-tags"
			placeholder="Tag, e.g. trip"
			aria-label="Tag to add"
			maxlength="40"
		/>
		<datalist id="tagbar-tags">
			{#each allTags as t (t.id)}<option value={t.name}></option>{/each}
		</datalist>
		<button class="primary" formaction={act('tagMany')} disabled={busy || !name.trim()}
			>Tag {n} {plural}</button
		>
	</span>
	{#if onThem.length}
		<span class="group">
			<select name="tagId" bind:value={removing} aria-label="Tag to remove">
				<option value="">Remove a tag…</option>
				{#each onThem as t (t.id)}<option value={String(t.id)}>#{t.name}</option>{/each}
			</select>
			<button formaction={act('untagMany')} disabled={busy || !removing}>Remove</button>
		</span>
	{/if}
	<button type="button" class="link" onclick={onclear}>Clear</button>
	{#if problem}<span class="problem">{problem}</span>{/if}
</form>

<style>
	.tagbar {
		position: sticky;
		top: var(--pin-top, 0);
		z-index: 5;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 14px;
		background: var(--surface);
		border: 1px solid var(--accent);
		border-radius: var(--radius);
		padding: 8px 12px;
		margin-bottom: 10px;
	}
	.group {
		display: inline-flex;
		gap: 6px;
		align-items: center;
	}
	input,
	select,
	button {
		font: inherit;
		color: var(--text);
	}
	input,
	select {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		padding: 4px 8px;
	}
	input {
		width: 11rem;
	}
	button:not(.link) {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface-2);
		padding: 4px 10px;
		cursor: pointer;
	}
	.primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--surface);
	}
	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.link {
		background: none;
		border: none;
		color: var(--accent);
		cursor: pointer;
		padding: 0;
	}
	.problem {
		color: var(--danger, var(--warning));
	}
</style>
