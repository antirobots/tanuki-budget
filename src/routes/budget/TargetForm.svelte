<script lang="ts">
	import { act } from '#lib/forms.ts';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { plainAmount } from '#lib/format.ts';
	import type { BudgetCategory } from '#lib/server/budget/budget.ts';
	import { MONTHS, WEEKDAYS, ordinal, weekdayDate, weekdayOf } from './labels.ts';

	let {
		category,
		submit,
		oncancel
	}: { category: BudgetCategory; submit: SubmitFunction; oncancel: () => void } = $props();

	const t = $derived(category.target);
	// Starts from the category's current target; edits stay local until saved.
	let draft = $state(blank());
	$effect(() => {
		draft = blank();
	});

	function blank() {
		const t = category.target;
		return {
			kind: t?.kind ?? 'monthly',
			amount: t ? plainAmount(t.amount) : '',
			mode: t?.mode ?? 'set_aside',
			weekday: String(t?.kind === 'weekly' && t.startDate ? weekdayOf(t.startDate) : 4),
			start: t?.kind === 'biweekly' ? (t.startDate ?? '') : '',
			monthOfYear: String(t?.monthOfYear ?? 1),
			dueDay: t?.dueDay ? String(t.dueDay) : '',
			due: t?.dueDate ?? '',
			every: String(t?.everyMonths ?? 1),
			// The next date it's due (shown for every few months).
			firstDue: t?.dueOn && (t.everyMonths ?? 1) > 1 ? t.dueOn : ''
		};
	}
	const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
	const EVERY = Array.from({ length: 11 }, (_, i) => i + 2);
</script>

<form method="POST" action={act('target')} use:enhance={submit} class="target-form">
	<input type="hidden" name="category" value={category.id} />
	<label>
		<span>Repeats</span>
		<select name="kind" bind:value={draft.kind}>
			<option value="weekly">Weekly</option>
			<option value="biweekly">Every 2 weeks</option>
			<option value="monthly">Monthly</option>
			<option value="yearly">Yearly</option>
			<option value="by_date">Once, by a date (no repeat)</option>
		</select>
	</label>
	<label>
		<span>I need</span>
		<input
			class="amount"
			name="amount"
			inputmode="decimal"
			bind:value={draft.amount}
			placeholder="0.00"
			required
		/>
	</label>
	{#if draft.kind === 'weekly'}
		<input type="hidden" name="start" value={weekdayDate(Number(draft.weekday))} />
		<label>
			<span>Every</span>
			<select bind:value={draft.weekday}>
				{#each WEEKDAYS as day, i (day)}<option value={String(i)}>{day}</option>{/each}
			</select>
		</label>
	{:else if draft.kind === 'biweekly'}
		<label title="Any one of the dates, such as the last or next payment">
			<span>Starting</span>
			<input type="date" name="start" bind:value={draft.start} required />
		</label>
	{:else if draft.kind === 'monthly'}
		<label>
			<span>Every</span>
			<select name="every" bind:value={draft.every}>
				<option value="1">month</option>
				{#each EVERY as n (n)}<option value={String(n)}>{n} months</option>{/each}
			</select>
		</label>
		{#if draft.every === '1'}
			<label>
				<span>Due on</span>
				<select name="dueDay" bind:value={draft.dueDay}>
					<option value="">any day</option>
					{#each DAYS as d (d)}<option value={String(d)}>the {ordinal(d)}</option>{/each}
				</select>
			</label>
		{:else}
			<label>
				<span>Next due</span>
				<input type="date" name="firstDue" bind:value={draft.firstDue} required />
			</label>
		{/if}
	{:else if draft.kind === 'yearly'}
		<label>
			<span>Every</span>
			<span class="pair">
				<select name="monthOfYear" bind:value={draft.monthOfYear}>
					{#each MONTHS as m, i (m)}<option value={String(i + 1)}>{m}</option>{/each}
				</select>
				<select name="dueDay" bind:value={draft.dueDay} aria-label="Day">
					<option value="">any day</option>
					{#each DAYS as d (d)}<option value={String(d)}>{d}</option>{/each}
				</select>
			</span>
		</label>
	{:else}
		<label>
			<span>By</span>
			<input type="date" name="due" bind:value={draft.due} required />
		</label>
	{/if}
	{#if draft.kind === 'weekly' || draft.kind === 'biweekly' || (draft.kind === 'monthly' && draft.every === '1')}
		<label>
			<span>Each time</span>
			<select name="mode" bind:value={draft.mode}>
				<option value="set_aside">Set aside another</option>
				<option value="refill">Refill up to</option>
			</select>
		</label>
	{/if}
	<div class="buttons">
		<button class="primary">Save target</button>
		<button type="button" onclick={oncancel}>Cancel</button>
	</div>
</form>
{#if t}
	<form method="POST" action={act('target')} use:enhance={submit} class="remove">
		<input type="hidden" name="category" value={category.id} />
		<input type="hidden" name="kind" value="none" />
		<button class="danger">Remove target</button>
	</form>
{/if}

<style>
	.target-form {
		display: grid;
		gap: 8px;
	}
	label {
		display: grid;
		grid-template-columns: 90px minmax(0, 1fr);
		align-items: center;
		gap: 8px;
	}
	label > span:first-child {
		font-size: 0.85rem;
		color: var(--text-2);
	}
	.pair {
		display: flex;
		gap: 6px;
	}
	.amount {
		text-align: right;
	}
	.remove {
		margin-top: 6px;
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 4px;
	}
</style>
