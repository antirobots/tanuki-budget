<script lang="ts">
	/**
	 * A transaction typed in by hand, as a row above the account's list (as in YNAB). With a
	 * repeat, or a date after today, it's saved as a scheduled transaction instead.
	 */
	import { enhance, type SubmitFunction } from '$app/forms';
	import { tick, untrack } from 'svelte';
	import CategoryPicker, { type PickerGroup } from '#lib/components/CategoryPicker.svelte';
	import { REPEATS } from '#lib/schedules.ts';

	interface Props {
		categories: PickerGroup[];
		/** Payees used before, with their last category: picking one fills in its category. */
		payees: { payee: string; categoryId: number | null }[];
		onBudget: boolean;
		today: string;
		submit: SubmitFunction;
		busy: boolean;
		onclose: () => void;
	}
	let { categories, payees, onBudget, today, submit, busy, onclose }: Props = $props();

	let date = $state(untrack(() => today));
	let payee = $state('');
	let categoryId: number | null = $state(null);
	let memo = $state('');
	let outflow = $state('');
	let inflow = $state('');
	let repeat = $state('never');
	/** "Save and add another" keeps the form open. */
	let another = false;
	let payeeInput: HTMLInputElement | undefined = $state();

	const lastCategory = $derived(new Map(payees.map((p) => [p.payee.toLowerCase(), p.categoryId])));

	/** A payee used before brings its category, unless one was picked already. */
	function payeeChosen() {
		const c = lastCategory.get(payee.trim().toLowerCase());
		if (c !== undefined && categoryId === null) categoryId = c;
	}

	const later = $derived(repeat !== 'never' || date > today);

	const saving: SubmitFunction = (input) => {
		const after = submit(input);
		return async (opts) => {
			if (typeof after === 'function') await after(opts);
			if (opts.result.type !== 'success') return;
			if (!another) return onclose();
			payee = memo = outflow = inflow = '';
			categoryId = null;
			repeat = 'never';
			await tick();
			payeeInput?.focus();
		};
	};
</script>

<form method="POST" action="?/addTransaction" use:enhance={saving} class="add">
	<label class="f-date"
		><span>Date</span><input type="date" name="date" bind:value={date} required /></label
	>
	<label class="f-payee"
		><span>Payee</span><input
			name="payee"
			bind:value={payee}
			bind:this={payeeInput}
			onchange={payeeChosen}
			list="known-payees"
			autocomplete="off"
			required
		/></label
	>
	<datalist id="known-payees">
		{#each payees as p (p.payee)}<option value={p.payee}></option>{/each}
	</datalist>
	{#if onBudget}
		<div class="f-cat">
			<span>Category</span>
			<CategoryPicker groups={categories} bind:value={categoryId} name="category" />
		</div>
	{/if}
	<label class="f-memo"><span>Memo</span><input name="memo" bind:value={memo} /></label>
	<label class="f-out"
		><span>Outflow</span><input
			name="outflow"
			inputmode="decimal"
			placeholder="0.00"
			bind:value={outflow}
			oninput={() => outflow && (inflow = '')}
		/></label
	>
	<label class="f-in"
		><span>Inflow</span><input
			name="inflow"
			inputmode="decimal"
			placeholder="0.00"
			bind:value={inflow}
			oninput={() => inflow && (outflow = '')}
		/></label
	>
	<label class="f-repeat"
		><span>Repeat</span>
		<select name="repeat" bind:value={repeat}>
			<option value="never">Never</option>
			{#each REPEATS.filter(([, u]) => u !== 'once') as [every, unit, words] (`${every}:${unit}`)}
				<option value="{every}:{unit}">{words}</option>
			{/each}
		</select>
	</label>
	<div class="buttons">
		{#if later}
			<span class="note"
				>{date > today
					? 'Saved as a scheduled transaction, entered on its date.'
					: 'Entered now, and scheduled to repeat.'}</span
			>
		{/if}
		<button type="button" onclick={onclose}>Cancel</button>
		<button class="primary" disabled={busy} onclick={() => (another = false)}>Save</button>
		<button class="primary" disabled={busy} onclick={() => (another = true)}
			>Save and add another</button
		>
	</div>
</form>

<style>
	.add {
		display: grid;
		grid-template-columns: 150px minmax(0, 1.4fr) minmax(0, 1.4fr) minmax(0, 1fr) 110px 110px 150px;
		gap: 10px;
		align-items: end;
		padding: 12px;
		margin-bottom: 14px;
		background: var(--surface);
		border: 1px solid var(--accent);
		border-radius: var(--radius);
	}
	label,
	.f-cat {
		display: grid;
		gap: 3px;
		font-size: 0.85rem;
		min-width: 0;
	}
	label > span,
	.f-cat > span {
		color: var(--text-2);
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
		background: var(--bg);
		padding: 5px 8px;
		min-width: 0;
	}
	.f-out input,
	.f-in input {
		text-align: right;
	}
	.buttons {
		grid-column: 1 / -1;
		display: flex;
		justify-content: flex-end;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}
	.note {
		margin-right: auto;
		font-size: 0.85rem;
		color: var(--text-2);
	}
	button {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 5px 12px;
		cursor: pointer;
	}
	.primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--surface);
	}
	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
	@media (max-width: 1100px) {
		.add {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.f-payee,
		.f-cat,
		.f-memo {
			grid-column: 1 / -1;
		}
	}
</style>
