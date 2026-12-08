<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { formatMoney } from '#lib/money.ts';
	import { monthName, withParam } from '#lib/period.ts';
	import PeriodPicker from '../PeriodPicker.svelte';
	import StackedBars from '../StackedBars.svelte';
	import TxnList from '../TxnList.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const color = (i: number, key: string) =>
		key === 'other' ? 'var(--series-other)' : `var(--series-${i + 1})`;
	const series = $derived(data.series.map((s, i) => ({ ...s, color: color(i, s.key) })));

	const highest = $derived(
		data.totals.reduce((best, t, i) => (t > data.totals[best] ? i : best), 0)
	);
	const lowest = $derived(
		data.totals.reduce((best, t, i) => (t < data.totals[best] ? i : best), 0)
	);
	const avgChange = $derived(data.average - data.averageBefore);

	function compare(e: Event) {
		const v = (e.currentTarget as HTMLSelectElement).value;
		goto(withParam(page.url, 'focus', v || null), { reset: false });
	}
	function pick(key: string, month: string) {
		if (key === 'other') return;
		const q = new URLSearchParams(page.url.searchParams.toString());
		const same = q.get('show') === key && q.get('m') === month;
		if (same) {
			q.delete('show');
			q.delete('m');
		} else {
			q.set('show', key);
			q.set('m', month);
		}
		goto(`?${q}`, { reset: false });
	}
	const closeHref = $derived.by(() => {
		const q = new URLSearchParams(page.url.searchParams.toString());
		q.delete('show');
		q.delete('m');
		return `?${q}`;
	});
</script>

<svelte:head><title>Trends · Insights · Tanuki</title></svelte:head>

<div class="bar">
	<PeriodPicker period={data.period} only={['3m', '6m', '12m', 'ytd', 'year', 'all']} />
	<label class="compare"
		><span class="muted">Compare</span>
		<select value={data.focus} onchange={compare}>
			<option value="">All spending, by group</option>
			<optgroup label="A group, by category">
				{#each data.groups as g (g.id)}<option value="g:{g.id}">{g.name}</option>{/each}
			</optgroup>
			<optgroup label="One category">
				{#each data.categories as c (c.id)}<option value="c:{c.id}">{c.name}</option>{/each}
			</optgroup>
		</select>
	</label>
</div>

<div class="highlights">
	<div class="hl">
		<span class="label">Average month</span>
		<strong class="big num">{formatMoney(data.average)}</strong>
		{#if data.averageBefore}
			<span class="muted"
				>{avgChange >= 0 ? '▲' : '▼'}
				{formatMoney(Math.abs(avgChange))} vs the {data.months.length} months before</span
			>
		{/if}
	</div>
	{#if data.total}
		<div class="hl">
			<span class="label">Highest</span>
			<strong class="num">{formatMoney(data.totals[highest])}</strong>
			<span class="muted">{monthName(data.months[highest])}</span>
		</div>
		<div class="hl">
			<span class="label">Lowest</span>
			<strong class="num">{formatMoney(data.totals[lowest])}</strong>
			<span class="muted">{monthName(data.months[lowest])}</span>
		</div>
	{/if}
	{#if data.rise}
		<div class="hl">
			<span class="label">Rose the most</span>
			<strong>{data.rise.name}</strong>
			<span class="muted">▲ {formatMoney(data.rise.change)} vs the months before</span>
		</div>
	{/if}
</div>

<div class="card chart">
	{#if data.total}
		<div class="legend">
			{#each [...series] as s (s.key)}
				<span class="key"><i style:background={s.color}></i>{s.name}</span>
			{/each}
			<span class="key"><i class="dash"></i>Average month</span>
		</div>
		<StackedBars
			months={data.months}
			{series}
			average={data.months.length > 1 ? data.average : null}
			onpick={pick}
			label="Spending per month"
		/>
		<p class="muted hint">
			Point at a month for its breakdown; click a part of a bar for its transactions.
		</p>
	{:else}
		<p class="muted">No spending in {data.period.label}.</p>
	{/if}
</div>

{#if data.picked && data.month}
	<TxnList
		title="{data.pickedName ?? 'Spending'} · {monthName(data.month)}"
		rows={data.picked}
		today={data.today}
		{closeHref}
	/>
{/if}

<style>
	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px;
		margin-bottom: 16px;
	}
	.compare {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	select {
		font: inherit;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		padding: 5px 8px;
		max-width: 260px;
	}
	.highlights {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		gap: 10px;
		margin-bottom: 16px;
	}
	/* Two across on a phone: with an odd number, the first (the main figure) takes the
	   whole row, so none sits alone at the end. */
	@media (max-width: 640px) {
		.highlights > :first-child:nth-last-child(odd) {
			grid-column: 1 / -1;
		}
	}
	.hl {
		display: grid;
		align-content: start;
		gap: 2px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 10px 14px;
		min-width: 0;
	}
	.hl strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.hl .num {
		text-align: left;
	}
	.hl .big {
		font-size: 1.35rem;
	}
	.label {
		font-size: 0.8rem;
		color: var(--text-2);
	}
	.hl .muted {
		font-size: 0.82rem;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 14px 16px 6px;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 16px;
		margin-bottom: 10px;
		font-size: 0.85rem;
	}
	.key {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.key i {
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	.key i.dash {
		width: 16px;
		height: 0;
		border-top: 2px dashed var(--text);
		border-radius: 0;
		opacity: 0.7;
	}
	.hint {
		font-size: 0.8rem;
		text-align: center;
	}
</style>
