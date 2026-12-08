<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { formatMoney } from '#lib/money.ts';
	import { monthName, withParam } from '#lib/period.ts';
	import Donut, { type DonutSlice } from '../Donut.svelte';
	import PeriodPicker from '../PeriodPicker.svelte';
	import TxnList from '../TxnList.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const SLOTS = 6;
	const color = (i: number) => (i < SLOTS ? `var(--series-${i + 1})` : 'var(--series-other)');
	const spent = $derived(data.slices.filter((s) => s.amount > 0));
	/** The six biggest get a colour of their own; the rest share "Other". */
	const ring: DonutSlice[] = $derived.by(() => {
		const top = spent.slice(0, SLOTS).map((s, i) => ({ ...s, color: color(i) }));
		const rest = spent.slice(SLOTS).reduce((sum, s) => sum + s.amount, 0);
		return rest > 0
			? [
					...top,
					{ key: 'other', name: `${spent.length - SLOTS} more`, amount: rest, color: color(SLOTS) }
				]
			: top;
	});
	const colorOf = (key: string) => {
		const i = spent.findIndex((s) => s.key === key);
		return i < 0 ? 'transparent' : color(i);
	};
	const max = $derived(Math.max(1, ...data.slices.map((s) => s.amount)));

	let hover: string | null = $state(null);
	const pick = (key: string) =>
		goto(withParam(page.url, 'show', key === 'other' || key === data.show ? null : key), {
			reset: false
		});

	/** What the figures are compared with: "Nov", "the 3 months before". */
	const before = $derived.by(() => {
		if (data.months === 1) {
			const [y, m] = data.period.from.split('-').map(Number);
			return monthName(m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`, true);
		}
		return data.months === 12 ? 'the year before' : `the ${data.months} months before`;
	});
	/** "$64 more than Nov" in words, or nothing when there's nothing to compare. */
	function versus(now: number, then: number): string | null {
		if (!then && !now) return null;
		if (!then) return 'new';
		const d = now - then;
		if (Math.abs(d) < 100) return 'about the same';
		return `${formatMoney(Math.abs(d)).replace(/\.\d\d$/, '')} ${d > 0 ? 'more' : 'less'}`;
	}
	const biggestMove = $derived(
		[...data.slices]
			.filter((s) => s.before > 0 || s.amount > 0)
			.sort((a, b) => Math.abs(b.amount - b.before) - Math.abs(a.amount - a.before))[0] ?? null
	);
	const pickedName = $derived(
		data.show === 'all'
			? 'All spending'
			: (data.slices.find((s) => s.key === data.show)?.name ?? 'Spending')
	);
	const totalChange = $derived(data.total - data.totalBefore);
</script>

<svelte:head><title>Spending · Insights · Tanuki</title></svelte:head>

<div class="bar">
	<PeriodPicker period={data.period} />
	<div class="seg" role="group" aria-label="Show by">
		<a
			href={withParam(page.url, 'by', null)}
			aria-current={data.by === 'category' ? 'true' : undefined}
			data-sveltekit-reset="false">Categories</a
		>
		<a
			href={withParam(page.url, 'by', 'group')}
			aria-current={data.by === 'group' ? 'true' : undefined}
			data-sveltekit-reset="false">Groups</a
		>
	</div>
</div>

<div class="highlights">
	<div class="hl">
		<span class="label">Spent</span>
		<strong class="big num">{formatMoney(data.total)}</strong>
		{#if data.totalBefore}
			<span class="muted"
				>{totalChange >= 0 ? '▲' : '▼'}
				{formatMoney(Math.abs(totalChange))}
				{totalChange >= 0 ? 'more' : 'less'} than {before}</span
			>
		{/if}
	</div>
	<div class="hl">
		<span class="label">{data.months > 1 ? 'Per month' : 'Per day'}</span>
		<strong class="num"
			>{formatMoney(Math.round(data.total / (data.months > 1 ? data.months : data.days)))}</strong
		>
		<span class="muted"
			>{data.months > 1
				? `${formatMoney(Math.round(data.total / data.days))} a day`
				: `over ${data.days} day${data.days === 1 ? '' : 's'}`}</span
		>
	</div>
	{#if biggestMove && data.totalBefore}
		{@const d = biggestMove.amount - biggestMove.before}
		<button type="button" class="hl" onclick={() => pick(biggestMove.key)}>
			<span class="label">Biggest change</span>
			<strong>{biggestMove.name}</strong>
			<span class="muted">{d >= 0 ? '▲' : '▼'} {formatMoney(Math.abs(d))} vs {before}</span>
		</button>
	{/if}
	{#if data.payees[0]}
		<div class="hl">
			<span class="label">Most often</span>
			<strong>{data.payees[0].payee}</strong>
			<span class="muted">{data.payees[0].count} times · {formatMoney(data.payees[0].amount)}</span>
		</div>
	{/if}
	{#if data.largest}
		<div class="hl">
			<span class="label">Largest</span>
			<strong>{data.largest.payee}</strong>
			<span class="muted">{formatMoney(data.largest.amount)} · {data.largest.category}</span>
		</div>
	{/if}
</div>

{#if data.total > 0}
	<div class="main">
		<div class="card ring">
			<Donut
				slices={ring}
				total={data.total}
				label="Spent"
				selected={data.show}
				onpick={pick}
				{hover}
				onhover={(k) => (hover = k)}
			/>
			<p class="muted hint">Point at a slice for its share; click for its transactions.</p>
		</div>
		<div class="card list">
			<div class="list-head muted">
				<span>{data.by === 'group' ? 'Group' : 'Category'}</span>
				<span>Spent</span>
				<span class="vs">vs {before}</span>
			</div>
			{#each data.slices.filter((x) => x.amount !== 0) as s (s.key)}
				{@const v = versus(s.amount, s.before)}
				<button
					type="button"
					class="item"
					class:on={data.show === s.key}
					class:lit={hover === s.key || (hover === 'other' && spent.indexOf(s) >= SLOTS)}
					onclick={() => pick(s.key)}
					onpointerenter={() => (hover = spent.indexOf(s) >= SLOTS ? 'other' : s.key)}
					onpointerleave={() => (hover = null)}
				>
					<span class="name">
						<span class="sw" style:background={colorOf(s.key)}></span>
						{#if s.icon}<span class="icon">{s.icon}</span>{/if}
						<span class="text">{s.name}</span>
					</span>
					<span class="num amt">{formatMoney(s.amount)}</span>
					<span class="vs muted">{v ?? ''}</span>
					<span class="track"
						><span
							class="fill"
							style:width="{Math.max(0, (s.amount / max) * 100)}%"
							style:background={colorOf(s.key)}
						></span></span
					>
					<span class="pct muted"
						>{s.amount > 0 && data.total
							? `${s.amount / data.total < 0.01 ? '<1' : Math.round((s.amount / data.total) * 100)}%`
							: ''}</span
					>
				</button>
			{/each}
		</div>
	</div>
{:else}
	<p class="muted">No spending in {data.period.label}.</p>
{/if}

{#if data.picked}
	<TxnList
		title="{pickedName} · {data.period.label}"
		rows={data.picked}
		today={data.today}
		closeHref={withParam(page.url, 'show', null)}
	/>
{:else if data.total > 0}
	<p class="more">
		<a href={withParam(page.url, 'show', 'all')} data-sveltekit-reset="false"
			>See all spending transactions</a
		>
	</p>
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
	.seg {
		display: inline-flex;
		background: var(--surface-2);
		border-radius: 8px;
		padding: 2px;
	}
	.seg a {
		padding: 4px 12px;
		border-radius: 6px;
		color: var(--text-2);
		text-decoration: none;
		font-size: 0.9rem;
	}
	.seg a[aria-current='true'] {
		background: var(--surface);
		color: var(--text);
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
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
		text-align: left;
		font: inherit;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 10px 14px;
		min-width: 0;
	}
	button.hl {
		cursor: pointer;
	}
	button.hl:hover {
		border-color: var(--accent);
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
	.main {
		display: grid;
		grid-template-columns: minmax(260px, 1fr) minmax(0, 1.4fr);
		gap: 16px;
		align-items: start;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
	}
	.ring {
		padding: 20px 16px 8px;
	}
	.hint {
		text-align: center;
		font-size: 0.8rem;
	}
	.list {
		padding: 6px 0;
	}
	.list-head,
	.item {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 100px 120px;
		column-gap: 12px;
		padding: 0 14px;
	}
	.list-head {
		font-size: 0.78rem;
		padding-bottom: 6px;
		border-bottom: 1px solid var(--line);
	}
	.list-head span:not(:first-child) {
		text-align: right;
	}
	.item {
		grid-template-rows: auto auto;
		row-gap: 4px;
		width: 100%;
		font: inherit;
		color: var(--text);
		background: none;
		border: none;
		text-align: left;
		padding-top: 8px;
		padding-bottom: 8px;
		cursor: pointer;
		border-left: 3px solid transparent;
	}
	.item:hover,
	.item.lit {
		background: var(--surface-2);
	}
	.item.on {
		border-left-color: var(--accent);
		background: var(--accent-soft);
	}
	.name {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	.text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sw {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	.amt {
		text-align: right;
	}
	.vs {
		text-align: right;
		font-size: 0.82rem;
	}
	.track {
		grid-column: 1 / 3;
		height: 6px;
		border-radius: 3px;
		background: var(--surface-2);
		overflow: hidden;
	}
	.fill {
		display: block;
		height: 100%;
		border-radius: 3px;
	}
	.pct {
		font-size: 0.78rem;
		text-align: right;
		line-height: 6px;
	}
	.more {
		margin-top: 14px;
	}
	.more a {
		color: var(--accent);
	}
	@media (max-width: 860px) {
		.main {
			grid-template-columns: minmax(0, 1fr);
		}
		.list-head,
		.item {
			grid-template-columns: minmax(0, 1fr) 90px;
		}
		.vs {
			display: none;
		}
		.list-head .vs {
			display: none;
		}
	}
</style>
