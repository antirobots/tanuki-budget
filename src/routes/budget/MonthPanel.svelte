<script lang="ts">
	import { act } from '#lib/forms.ts';
	import type { SubmitFunction } from '$app/forms';
	import { monthLabel } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import type { AutoAssign } from '#lib/server/budget/autoassign.ts';
	import type { BudgetCategory, MonthBudget } from '#lib/server/budget/budget.ts';
	import AutoAssignList from './AutoAssign.svelte';
	import NoteForm from './NoteForm.svelte';

	interface Props {
		budget: MonthBudget;
		/** Selected categories; empty means the whole month. */
		selected: BudgetCategory[];
		values: Record<number, Record<AutoAssign, number>>;
		submit: SubmitFunction;
		busy: boolean;
		onclear: () => void;
	}
	let { budget: b, selected, values, submit, busy, onclear }: Props = $props();

	const whole = $derived(selected.length === 0);
	const all = $derived(b.groups.flatMap((g) => g.categories).filter((c) => !c.hidden));
	const shown = $derived(whole ? all : selected);
	/** What auto-assign works on for the whole month: visible spending categories. */
	const autoOn = $derived(whole ? all.filter((c) => c.kind === 'regular') : selected);
	const sum = (f: (c: BudgetCategory) => number) => shown.reduce((s, c) => s + f(c), 0);
</script>

<header class="panel-head">
	<h2>{whole ? `${monthLabel(b.month)}` : `${selected.length} categories selected`}</h2>
	{#if !whole}<button type="button" class="close" aria-label="Clear selection" onclick={onclear}
			>×</button
		>{/if}
</header>

<section>
	<div class="line big">
		<span>Available</span>
		<span class="num">{formatMoney(sum((c) => c.available))}</span>
	</div>
	<div class="line">
		<span>Left over from last month</span>
		<span class="num">{formatMoney(sum((c) => c.available - c.assigned - c.activity))}</span>
	</div>
	<div class="line">
		<span>Assigned this month</span><span class="num">{formatMoney(sum((c) => c.assigned))}</span>
	</div>
	<div class="line">
		<span>Activity</span><span class="num">{formatMoney(sum((c) => c.activity))}</span>
	</div>
	{#if whole}
		<div class="line">
			<span>Assigned in future months</span><span class="num">{formatMoney(b.assignedLater)}</span>
		</div>
		<div class="line">
			<span>Ready to Assign</span><span class="num">{formatMoney(b.readyToAssign)}</span>
		</div>
	{/if}
</section>

<section>
	<h3>Auto-assign{whole ? '' : ' to the selected'}</h3>
	<AutoAssignList
		month={b.month}
		categories={autoOn}
		ids={whole ? [] : selected.map((c) => c.id)}
		{values}
		{submit}
		{busy}
	/>
	{#if whole}<p class="hint muted">Tick categories in the list to auto-assign only those.</p>{/if}
</section>

{#if whole}
	<section>
		<h3>Note for {monthLabel(b.month)}</h3>
		<NoteForm action={act('monthNote')} fields={{ month: b.month }} note={b.note} {submit} />
	</section>
{/if}

<style>
	.hint {
		font-size: 0.8rem;
		margin: 8px 0 0;
	}
</style>
