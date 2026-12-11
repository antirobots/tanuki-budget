<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let busy = $state(false);
	// svelte-ignore state_referenced_locally
	let type = $state(form?.type || 'checking');
	const chosen = $derived(data.types.find((t) => t.key === type));
</script>

<svelte:head><title>Add account · Tanuki</title></svelte:head>

<section class="add card">
	<h1>Add an account</h1>
	<form
		method="POST"
		action="?/add"
		use:enhance={() => {
			busy = true;
			return async ({ update }) => {
				await update({ reset: false });
				busy = false;
			};
		}}
	>
		<label>
			Name
			<input name="name" required maxlength="60" autocomplete="off" value={form?.name ?? ''} />
		</label>

		<fieldset>
			<legend>What kind of account is it?</legend>
			{#each data.types as t (t.key)}
				<label class="kind">
					<input type="radio" name="type" value={t.key} bind:group={type} />
					<span><strong>{t.label}</strong><span class="muted">{t.help}</span></span>
				</label>
			{/each}
		</fieldset>

		{#if chosen?.asksBalance}
			<label>
				{chosen.balanceLabel}
				<input
					name="balance"
					inputmode="decimal"
					autocomplete="off"
					placeholder="0.00"
					value={form?.balance ?? ''}
				/>
			</label>
			<p class="muted hint">
				{#if type === 'card'}
					What you owe, as a positive number. Leave it empty if you owe nothing.
				{:else}
					Today's balance becomes the starting balance. You can leave it empty.
				{/if}
			</p>
		{/if}

		{#if form?.problem}<p class="error" role="alert">{form.problem}</p>{/if}
		<div class="buttons">
			<button class="primary" disabled={busy}>{busy ? 'Adding…' : 'Add account'}</button>
			<a href="/">Cancel</a>
		</div>
	</form>
</section>

<style>
	.add {
		max-width: 480px;
		margin: 24px auto;
	}
	h1 {
		margin: 0 0 16px;
		font-size: 1.3rem;
	}
	form {
		display: grid;
		gap: 14px;
	}
	label {
		display: grid;
		gap: 4px;
		font-weight: 600;
	}
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 8px;
	}
	legend {
		font-weight: 600;
		margin-bottom: 6px;
		padding: 0;
	}
	.kind {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		font-weight: 400;
		padding: 8px 10px;
		border: 1px solid var(--line);
		border-radius: 8px;
		cursor: pointer;
	}
	.kind:has(input:checked) {
		border-color: var(--accent);
		background: var(--accent-soft);
	}
	.kind input {
		margin-top: 3px;
	}
	.kind span {
		display: grid;
		gap: 2px;
	}
	.hint {
		margin: -8px 0 0;
		font-size: 0.85rem;
	}
	.buttons {
		display: flex;
		gap: 16px;
		align-items: center;
	}
</style>
