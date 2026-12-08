<script lang="ts">
	import { act } from '#lib/forms.ts';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { formatMoney } from '#lib/money.ts';
	import type { AutoAssign } from '#lib/server/budget/autoassign.ts';
	import type { BudgetCategory } from '#lib/server/budget/budget.ts';
	import { AUTO_LABELS } from './labels.ts';

	interface Props {
		month: string;
		/** The categories it applies to. */
		categories: BudgetCategory[];
		/** Empty: every visible spending category (the server picks them). */
		ids: number[];
		values: Record<number, Record<AutoAssign, number>>;
		submit: SubmitFunction;
		busy: boolean;
	}
	let { month, categories, ids, values, submit, busy }: Props = $props();

	const OPTIONS = Object.keys(AUTO_LABELS) as AutoAssign[];

	/** Underfunded: how much it adds. Overfunded: how much goes back. The others: what Assigned comes to. */
	function amount(o: AutoAssign): number {
		let total = 0;
		for (const c of categories) {
			const v = values[c.id]?.[o] ?? c.assigned;
			total += o === 'underfunded' ? v - c.assigned : o === 'overfunded' ? c.assigned - v : v;
		}
		return total;
	}
	const changes = (o: AutoAssign) =>
		categories.some((c) => (values[c.id]?.[o] ?? c.assigned) !== c.assigned);
</script>

<ul class="auto">
	{#each OPTIONS as o (o)}
		<li>
			<form method="POST" action={act('autoAssign')} use:enhance={submit}>
				<input type="hidden" name="month" value={month} />
				<input type="hidden" name="option" value={o} />
				<input type="hidden" name="categories" value={ids.join(',')} />
				<button
					class="row"
					disabled={busy || !changes(o)}
					title={changes(o) ? '' : 'Nothing would change'}
				>
					<span>{AUTO_LABELS[o]}</span>
					<span class="num">{formatMoney(amount(o))}</span>
				</button>
			</form>
		</li>
	{/each}
</ul>

<style>
	.auto {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 4px;
	}
	.row {
		display: flex;
		width: 100%;
		justify-content: space-between;
		gap: 12px;
		background: var(--surface-2);
		border: none;
		border-radius: 6px;
		padding: 6px 10px;
		color: var(--accent);
		text-align: left;
	}
	.row:hover:not(:disabled) {
		filter: brightness(0.97);
	}
	.row:disabled {
		color: var(--text-2);
		opacity: 0.7;
	}
</style>
