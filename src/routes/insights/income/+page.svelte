<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { SvelteSet } from 'svelte/reactivity';
	import { formatMoney } from '#lib/money.ts';
	import { monthName } from '#lib/period.ts';
	import { scaleTop } from '../axis.ts';
	import PeriodPicker from '../PeriodPicker.svelte';
	import TxnList from '../TxnList.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const n = $derived(data.months.length);
	const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
	const totalIn = $derived(sum(data.incomeTotals));
	const totalOut = $derived(sum(data.expenseTotals));
	const saved = $derived(totalIn - totalOut);
	const net = $derived(data.months.map((_, i) => data.incomeTotals[i] - data.expenseTotals[i]));
	const rate = $derived(totalIn > 0 ? Math.round((saved / totalIn) * 100) : null);
	const savedBefore = $derived(data.incomeBefore - data.spentBefore);

	/** Groups folded away in the table. */
	const folded = new SvelteSet<string>();
	const money = (c: number) => (c === 0 ? '—' : formatMoney(c));

	function pick(key: string, month: string) {
		const q = new URLSearchParams(page.url.searchParams.toString());
		if (q.get('show') === key && q.get('m') === month) {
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
	const isOn = (key: string, month: string) => data.show === key && data.month === month;

	// The chart: money in and money out side by side each month, what was kept beneath.
	let W = $state(800);
	const H = 200;
	const TOP = 10;
	const BOTTOM = 22;
	const LEFT = 56;
	const top = $derived(scaleTop([...data.incomeTotals, ...data.expenseTotals]).top);
	const y = (v: number) => Math.max(TOP, TOP + (1 - v / top) * (H - TOP - BOTTOM));
	const slot = $derived((W - LEFT) / Math.max(1, n));
	const bw = $derived(Math.max(5, Math.min(30, slot * 0.3)));
	const axis = (v: number) =>
		v >= 100_000 ? `$${Number((v / 100_000).toFixed(1))}k` : formatMoney(v).replace(/\.00$/, '');
	let hover: number | null = $state(null);
	/** A bar with rounded top corners. */
	const bar = (x: number, v: number) => {
		const y0 = y(0);
		const y1 = y(Math.max(0, v));
		const r = Math.min(4, y0 - y1, bw / 2);
		return `M ${x} ${y0} V ${y1 + r} q 0 -${r} ${r} -${r} H ${x + bw - r} q ${r} 0 ${r} ${r} V ${y0} Z`;
	};
</script>

<svelte:head><title>Income vs expense · Insights · Tanuki</title></svelte:head>

<div class="bar">
	<PeriodPicker period={data.period} only={['1m', '3m', '6m', '12m', 'ytd', 'year', 'all']} />
</div>

<div class="highlights">
	<div class="hl">
		<span class="label">Came in</span>
		<strong class="big num">{formatMoney(totalIn)}</strong>
		{#if n > 1}<span class="muted">{formatMoney(Math.round(totalIn / n))} a month</span>{/if}
	</div>
	<div class="hl">
		<span class="label">Spent</span>
		<strong class="big num">{formatMoney(totalOut)}</strong>
		{#if n > 1}<span class="muted">{formatMoney(Math.round(totalOut / n))} a month</span>{/if}
	</div>
	<div class="hl">
		<span class="label">{saved >= 0 ? 'Kept' : 'Spent more than came in'}</span>
		<strong class="big num" class:neg={saved < 0}>{formatMoney(Math.abs(saved))}</strong>
		<span class="muted"
			>{rate !== null && saved >= 0 ? `${rate}% of what came in · ` : ''}{savedBefore
				? `${saved - savedBefore >= 0 ? '▲' : '▼'} ${formatMoney(Math.abs(saved - savedBefore))} vs before`
				: ''}</span
		>
	</div>
</div>

{#if totalIn || totalOut}
	<div class="card chart">
		<div class="legend">
			<span class="key"><i style:background="var(--series-3)"></i>Came in</span>
			<span class="key"><i style:background="var(--series-2)"></i>Spent</span>
			<span class="muted">Kept is shown under each month</span>
		</div>
		<div class="plot" bind:clientWidth={W}>
			<svg
				viewBox="0 -6 {W} {H + 24}"
				role="img"
				aria-label="Income and spending per month"
				onpointerleave={() => (hover = null)}
			>
				{#each [0, top / 2, top] as t (t)}
					<line x1={LEFT} x2={W} y1={y(t)} y2={y(t)} class="grid" />
					<text x={LEFT - 8} y={y(t) + 4} class="tick">{axis(t)}</text>
				{/each}
				{#each data.months as m, i (m)}
					{@const cx = LEFT + slot * i + slot / 2}
					<rect
						x={LEFT + slot * i}
						y={TOP}
						width={slot}
						height={H - TOP}
						class="col"
						class:lit={hover === i}
						role="presentation"
						onpointerenter={() => (hover = i)}
					/>
					<path
						d={bar(cx - bw - 1, data.incomeTotals[i])}
						fill="var(--series-3)"
						pointer-events="none"
					/>
					<path
						d={bar(cx + 1, data.expenseTotals[i])}
						fill="var(--series-2)"
						pointer-events="none"
					/>
					{@const both = data.incomeTotals[i] > top && data.expenseTotals[i] > top}
					{#each [[cx - bw - 1, data.incomeTotals[i], 'end'], [cx + 1, data.expenseTotals[i], 'start']] as const as [bx, v, side] (bx)}
						{#if v > top}
							<path d="M {bx - 2} {TOP + 14} l {bw / 2 + 2} -5 l {bw / 2 + 2} 5" class="break" />
							<!-- Both bars cut: the labels sit either side of the pair instead of on top of each other. -->
							<text
								x={both ? (side === 'end' ? cx - 3 : cx + 3) : bx + bw / 2}
								y={TOP - 3}
								class="cut"
								text-anchor={both ? side : 'middle'}>{axis(v)}</text
							>
						{/if}
					{/each}
					<text x={cx} y={H - 6} class="month">{monthName(m, true)}</text>
					<text x={cx} y={H + 12} class="kept" class:neg={net[i] < 0}
						>{net[i] >= 0 ? '+' : '−'}{axis(Math.abs(net[i]))}</text
					>
				{/each}
			</svg>
			{#if hover !== null}
				{@const i = hover}
				<div
					class="tip"
					style:left="{Math.min(W - 200, Math.max(0, LEFT + slot * i + slot / 2 - 100))}px"
				>
					<strong>{monthName(data.months[i])}</strong>
					<span class="tip-row"
						><i style:background="var(--series-3)"></i>Came in<span class="num"
							>{formatMoney(data.incomeTotals[i])}</span
						></span
					>
					<span class="tip-row"
						><i style:background="var(--series-2)"></i>Spent<span class="num"
							>{formatMoney(data.expenseTotals[i])}</span
						></span
					>
					<span class="tip-row total"
						><i></i>Kept<span class="num">{formatMoney(net[i])}</span></span
					>
				</div>
			{/if}
		</div>
	</div>
{/if}

{#if data.picked && data.month}
	<TxnList
		title="{data.pickedName ?? ''} · {data.month === 'all'
			? data.period.label
			: monthName(data.month)}"
		rows={data.picked}
		today={data.today}
		income={data.pickedIncome}
		{closeHref}
	/>
{/if}

<div class="table-wrap">
	<table>
		<thead>
			<tr>
				<th class="name"></th>
				{#each data.months as m (m)}<th class="num">{monthName(m, n > 6)}</th>{/each}
				{#if n > 1}<th class="num">Average</th>{/if}
				<th class="num">Total</th>
			</tr>
		</thead>
		<tbody>
			<tr class="section"><th class="name" colspan={n + 3}>Came in</th></tr>
			{#each data.incomeRows as r (r.key)}
				<tr>
					<th class="name" title={r.name}>{r.name}</th>
					{#each r.values as v, i (i)}
						<td class="num"
							><button
								type="button"
								class:on={isOn(r.key, data.months[i])}
								disabled={!v}
								onclick={() => pick(r.key, data.months[i])}>{money(v)}</button
							></td
						>
					{/each}
					{#if n > 1}<td class="num muted">{money(Math.round(r.total / n))}</td>{/if}
					<td class="num"
						><button type="button" class:on={isOn(r.key, 'all')} onclick={() => pick(r.key, 'all')}
							>{money(r.total)}</button
						></td
					>
				</tr>
			{/each}
			<tr class="total">
				<th class="name">Total came in</th>
				{#each data.incomeTotals as v, i (i)}<td class="num">{formatMoney(v)}</td>{/each}
				{#if n > 1}<td class="num">{formatMoney(Math.round(totalIn / n))}</td>{/if}
				<td class="num">{formatMoney(totalIn)}</td>
			</tr>

			<tr class="section"><th class="name" colspan={n + 3}>Spent</th></tr>
			{#each data.groups as g (g.key)}
				<tr class="group">
					<th class="name">
						<button
							type="button"
							class="fold"
							aria-expanded={!folded.has(g.key)}
							onclick={() => (folded.has(g.key) ? folded.delete(g.key) : folded.add(g.key))}
							><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
							{#if g.icon}{g.icon}{/if}
							{g.name}</button
						>
					</th>
					{#each g.values as v, i (i)}<td class="num">{money(v)}</td>{/each}
					{#if n > 1}<td class="num muted">{money(Math.round(g.total / n))}</td>{/if}
					<td class="num">{money(g.total)}</td>
				</tr>
				{#if !folded.has(g.key) && g.key !== 'u'}
					{#each g.categories as c (c.key)}
						<tr class="cat">
							<th class="name"
								>{#if c.icon}{c.icon}{/if}
								{c.name}</th
							>
							{#each c.values as v, i (i)}
								<td class="num"
									><button
										type="button"
										class:on={isOn(c.key, data.months[i])}
										disabled={!v}
										onclick={() => pick(c.key, data.months[i])}>{money(v)}</button
									></td
								>
							{/each}
							{#if n > 1}<td class="num muted">{money(Math.round(c.total / n))}</td>{/if}
							<td class="num"
								><button
									type="button"
									class:on={isOn(c.key, 'all')}
									onclick={() => pick(c.key, 'all')}>{money(c.total)}</button
								></td
							>
						</tr>
					{/each}
				{/if}
			{/each}
			<tr class="total">
				<th class="name">Total spent</th>
				{#each data.expenseTotals as v, i (i)}<td class="num">{formatMoney(v)}</td>{/each}
				{#if n > 1}<td class="num">{formatMoney(Math.round(totalOut / n))}</td>{/if}
				<td class="num">{formatMoney(totalOut)}</td>
			</tr>
			<tr class="net">
				<th class="name">Kept</th>
				{#each net as v, i (i)}<td class="num" class:neg={v < 0}>{formatMoney(v)}</td>{/each}
				{#if n > 1}<td class="num" class:neg={saved < 0}>{formatMoney(Math.round(saved / n))}</td
					>{/if}
				<td class="num" class:neg={saved < 0}>{formatMoney(saved)}</td>
			</tr>
		</tbody>
	</table>
</div>

<style>
	.bar {
		margin-bottom: 16px;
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
	.neg {
		color: var(--negative);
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
		margin-bottom: 8px;
		font-size: 0.85rem;
	}
	.key {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.key i,
	.tip-row i {
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	.plot {
		position: relative;
	}
	svg {
		display: block;
		width: 100%;
		height: auto;
		overflow: visible;
	}
	.grid {
		stroke: var(--line);
	}
	.tick,
	.month,
	.kept {
		font-size: 11px;
		fill: var(--text-2);
		font-family: var(--font);
	}
	.tick {
		text-anchor: end;
	}
	.month,
	.kept {
		text-anchor: middle;
	}
	.kept {
		fill: var(--text);
		font-weight: 600;
	}
	.kept.neg {
		fill: var(--negative);
	}
	.break {
		fill: none;
		stroke: var(--surface);
		stroke-width: 3;
		pointer-events: none;
	}
	.cut {
		font-size: 10px;
		font-weight: 600;
		fill: var(--text);
		font-family: var(--font);
	}
	.col {
		fill: transparent;
	}
	.col.lit {
		fill: var(--surface-2);
	}
	.tip {
		position: absolute;
		top: 0;
		width: 200px;
		display: grid;
		gap: 3px;
		padding: 8px 10px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
		font-size: 0.82rem;
		pointer-events: none;
	}
	.tip-row {
		display: grid;
		grid-template-columns: 10px 1fr auto;
		gap: 6px;
		align-items: center;
	}
	.tip-row.total {
		border-top: 1px solid var(--line);
		padding-top: 3px;
		font-weight: 600;
	}
	.table-wrap {
		margin-top: 16px;
		overflow-x: auto;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9rem;
	}
	th,
	td {
		padding: 4px 10px;
		white-space: nowrap;
	}
	thead th {
		font-size: 0.78rem;
		font-weight: 500;
		color: var(--text-2);
		padding-top: 10px;
		padding-bottom: 8px;
		border-bottom: 1px solid var(--line);
	}
	th.name {
		text-align: left;
		font-weight: 400;
		position: sticky;
		left: 0;
		background: var(--surface);
		min-width: 180px;
		/* Bank names can be very long; the column stays pinned while the months scroll, so it
		   mustn't grow wider than the room it has. */
		max-width: 260px;
		overflow: hidden;
		text-overflow: ellipsis;
		box-shadow: inset -1px 0 0 var(--line);
	}
	th.name[colspan] {
		max-width: none;
		box-shadow: none;
	}
	@media (max-width: 640px) {
		th.name {
			min-width: 0;
			max-width: 40vw;
		}
	}
	.num {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.section th {
		font-weight: 600;
		padding-top: 14px;
		color: var(--text);
	}
	.group th,
	.group td {
		font-weight: 600;
		border-top: 1px solid var(--line);
	}
	.cat th {
		padding-left: 34px;
	}
	.total th,
	.total td,
	.net th,
	.net td {
		font-weight: 600;
		border-top: 1px solid var(--line);
		background: var(--surface-2);
	}
	.net th,
	.net td {
		font-size: 1rem;
	}
	td button {
		font: inherit;
		color: inherit;
		background: none;
		border: none;
		border-radius: 4px;
		padding: 2px 4px;
		margin: -2px -4px;
		cursor: pointer;
	}
	td button:hover:not(:disabled) {
		background: var(--accent-soft);
	}
	td button.on {
		background: var(--accent);
		color: var(--surface);
	}
	td button:disabled {
		cursor: default;
		color: var(--text-2);
	}
	.fold {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font: inherit;
		font-weight: 600;
		color: var(--text);
		background: none;
		border: none;
		padding: 0;
		cursor: pointer;
	}
	.fold svg {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		transition: transform 0.15s;
	}
	.fold[aria-expanded='true'] svg {
		transform: rotate(90deg);
	}
</style>
