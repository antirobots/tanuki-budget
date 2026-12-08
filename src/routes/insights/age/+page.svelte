<script lang="ts">
	import Segmented from '../Segmented.svelte';
	import { shortDate } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const pts = $derived(data.points);
	const change = $derived(data.current && data.then ? data.current.days - data.then.days : null);
	const highest = $derived(pts.reduce((b, p) => (!b || p.days > b.days ? p : b), pts[0] ?? null));
	const lowest = $derived(pts.reduce((b, p) => (!b || p.days < b.days ? p : b), pts[0] ?? null));

	let W = $state(800);
	const H = 240;
	const TOP = 12;
	const BOTTOM = 24;
	const LEFT = 44;
	const chart = $derived.by(() => {
		if (pts.length < 2) return null;
		const t = (d: string) => Date.parse(d);
		const t0 = t(pts[0].date);
		const t1 = t(pts.at(-1)!.date);
		const hi = Math.max(...pts.map((p) => p.days));
		const top = Math.max(10, Math.ceil(hi / 10) * 10);
		const x = (d: string) => LEFT + ((t(d) - t0) / (t1 - t0 || 1)) * (W - LEFT - 6);
		const y = (v: number) => TOP + (1 - v / top) * (H - TOP - BOTTOM);
		const line = pts.map((p) => `${x(p.date).toFixed(1)},${y(p.days).toFixed(1)}`).join(' ');
		const area = `M ${x(pts[0].date)} ${y(0)} L ${line.replaceAll(' ', ' L ')} L ${x(pts.at(-1)!.date)} ${y(0)} Z`;
		// Month labels: the first of each month, thinned to fit.
		const firsts: string[] = [];
		for (const p of pts) {
			const m = `${p.date.slice(0, 7)}-01`;
			if (!firsts.includes(m) && m >= pts[0].date) firsts.push(m);
		}
		const step = Math.max(1, Math.ceil((firsts.length * 48) / (W - LEFT)));
		return { x, y, line, area, top, labels: firsts.filter((_, i) => i % step === 0) };
	});
	let hover: number | null = $state(null);
	function onMove(e: PointerEvent) {
		if (!chart) return;
		const box = (e.currentTarget as SVGElement).getBoundingClientRect();
		const px = ((e.clientX - box.left) / box.width) * W;
		let best = 0;
		pts.forEach((p, i) => {
			if (Math.abs(chart.x(p.date) - px) < Math.abs(chart.x(pts[best].date) - px)) best = i;
		});
		hover = best;
	}
	const MONTHS = [
		'Jan',
		'Feb',
		'Mar',
		'Apr',
		'May',
		'Jun',
		'Jul',
		'Aug',
		'Sep',
		'Oct',
		'Nov',
		'Dec'
	];
</script>

<svelte:head><title>Age of money · Insights · Tanuki</title></svelte:head>

<div class="highlights">
	<div class="hl">
		<span class="label">Age of money today</span>
		<strong class="big num">{data.current ? `${data.current.days} days` : '—'}</strong>
		{#if change !== null}
			<span class="muted"
				>{change === 0
					? 'Same as a month ago'
					: `${change > 0 ? '▲' : '▼'} ${Math.abs(change)} day${Math.abs(change) === 1 ? '' : 's'} since a month ago`}</span
			>
		{/if}
	</div>
	{#if highest && lowest}
		<div class="hl">
			<span class="label">Highest</span>
			<strong class="num">{highest.days} days</strong>
			<span class="muted">{shortDate(highest.date, '0000')}</span>
		</div>
		<div class="hl">
			<span class="label">Lowest</span>
			<strong class="num">{lowest.days} days</strong>
			<span class="muted">{shortDate(lowest.date, '0000')}</span>
		</div>
	{/if}
</div>

<div class="card">
	<div class="head">
		<span class="muted">Days between money coming in and being spent</span>
		<Segmented
			label="Range"
			current={data.range}
			choices={[
				['3m', '3 months'],
				['6m', '6 months'],
				['ytd', 'YTD'],
				['1y', '1 year'],
				['3y', '3 years'],
				['all', 'All']
			].map(([key, label]) => ({ key, label, href: `?range=${key}` }))}
		/>
	</div>
	{#if chart}
		<div class="plot" bind:clientWidth={W}>
			<svg
				viewBox="0 0 {W} {H}"
				role="img"
				aria-label="Age of money over time"
				onpointermove={onMove}
				onpointerleave={() => (hover = null)}
			>
				{#each [0, chart.top / 2, chart.top] as t (t)}
					<line x1={LEFT} x2={W} y1={chart.y(t)} y2={chart.y(t)} class="grid" />
					<text x={LEFT - 8} y={chart.y(t) + 4} class="tick">{t}d</text>
				{/each}
				<path d={chart.area} class="area" />
				<polyline points={chart.line} class="line" />
				{#each chart.labels as d (d)}
					{@const m = Number(d.slice(5, 7))}
					<text x={chart.x(d)} y={H - 6} class="month"
						>{MONTHS[m - 1]}{m === 1 ? ` ’${d.slice(2, 4)}` : ''}</text
					>
				{/each}
				{#if hover !== null}
					{@const p = pts[hover]}
					<line x1={chart.x(p.date)} x2={chart.x(p.date)} y1={TOP} y2={H - BOTTOM} class="cursor" />
					<circle cx={chart.x(p.date)} cy={chart.y(p.days)} r="5" class="dot" />
				{/if}
			</svg>
			{#if hover !== null}
				{@const p = pts[hover]}
				<div class="tip" style:left="{Math.min(W - 150, Math.max(0, chart.x(p.date) - 75))}px">
					<strong>{p.days} days</strong>
					<span class="muted">{shortDate(p.date, '0000')}</span>
				</div>
			{/if}
		</div>
	{:else}
		<p class="muted">Not enough spending yet to work it out.</p>
	{/if}
</div>

<div class="card explain">
	<strong>What this means</strong>
	<p>
		Each dollar you spend is counted as coming from the oldest money you have. Age of money is how
		long that money had been sitting there, on average over your last 10 purchases.
	</p>
	<p class="muted">
		Higher is calmer: 30 days or more means this month's bills are being paid with last month's
		income. It climbs while you spend less than comes in, and drops after a big purchase uses up
		older money. It counts your budget accounts and your share of shared spending.
	</p>
</div>

<style>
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
		font-size: 1.6rem;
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
		padding: 14px 16px;
		margin-bottom: 16px;
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
		margin-bottom: 8px;
		font-size: 0.85rem;
	}
	.plot {
		position: relative;
	}
	svg {
		display: block;
		width: 100%;
		height: auto;
		overflow: visible;
		touch-action: pan-y;
	}
	.grid {
		stroke: var(--line);
	}
	.tick,
	.month {
		font-size: 11px;
		fill: var(--text-2);
		font-family: var(--font);
	}
	.tick {
		text-anchor: end;
	}
	.month {
		text-anchor: middle;
	}
	.area {
		fill: color-mix(in srgb, var(--series-6) 22%, transparent);
	}
	.line {
		fill: none;
		stroke: var(--series-6);
		stroke-width: 2;
		stroke-linejoin: round;
	}
	.cursor {
		stroke: var(--text-2);
		stroke-dasharray: 3 3;
	}
	.dot {
		fill: var(--series-6);
		stroke: var(--surface);
		stroke-width: 2;
	}
	.tip {
		position: absolute;
		top: 0;
		width: 150px;
		display: grid;
		padding: 6px 10px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
		font-size: 0.85rem;
		pointer-events: none;
	}
	.explain p {
		margin: 6px 0 0;
		font-size: 0.9rem;
		max-width: 70ch;
	}
</style>
