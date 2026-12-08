<script lang="ts">
	import { formatMoney } from '#lib/money.ts';
	import { monthLabel } from '#lib/format.ts';
	import PaceChart from './PaceChart.svelte';
	import { paceText, paceWarns } from '#lib/pace.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const p = $derived(data.pace);
	const name = $derived(monthLabel(data.month));
	const summary = $derived(
		p
			? (paceText(p) ??
					`Everyday: ${formatMoney(p.spent)} spent (before the budget started, so no budget line)`)
			: ''
	);
</script>

<svelte:head><title>Pace · Insights · Tanuki</title></svelte:head>

<nav class="months" aria-label="Months">
	{#if data.prev}<a href="?month={data.prev}" aria-label="Previous month">‹</a>{:else}<span
			class="off">‹</span
		>{/if}
	<strong>{name}</strong>
	{#if data.next}<a href="?month={data.next}" aria-label="Next month">›</a>{:else}<span class="off"
			>›</span
		>{/if}
	{#if data.month !== data.current}<a class="today" href="/insights/pace">This month</a>{/if}
</nav>

{#if p}
	<div class="card">
		<p class="summary" class:warn={p && paceWarns(p)}>
			{summary}{#if p.final}<span class="muted"> · final</span>{/if}
		</p>
		<PaceChart pace={p} monthName={name} />
	</div>
	<div class="card explain">
		<strong>What this means</strong>
		<p>
			Your everyday spending this month, day by day, against what you've assigned to it spread
			evenly over the month. Above the budget line you're spending faster than planned; below it,
			slower. The dashed line is what you'd usually spent by each day over the last 3 months.
		</p>
		<p class="muted">
			Everyday spending is the groups chosen in <a href="/settings">Settings</a>. Your part only,
			with refunds taken off.
		</p>
	</div>
{:else}
	<div class="card">
		<p>
			Spending pace is off. Choose your everyday groups in <a href="/settings">Settings</a>.
		</p>
	</div>
{/if}

<style>
	.months {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-bottom: 12px;
	}
	.months a,
	.months .off {
		font-size: 1.3rem;
		line-height: 1;
		padding: 2px 8px;
		text-decoration: none;
	}
	.months .off {
		color: var(--text-2);
		opacity: 0.4;
	}
	.months .today {
		font-size: 0.85rem;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 14px 16px;
		margin-bottom: 16px;
	}
	.summary {
		margin: 0 0 10px;
		font-weight: 600;
	}
	.summary.warn {
		color: var(--warning);
	}
	.explain p {
		margin: 6px 0 0;
		font-size: 0.9rem;
		max-width: 70ch;
	}
</style>
