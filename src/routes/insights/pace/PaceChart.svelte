<script lang="ts">
	import { formatMoney } from '#lib/money.ts';
	import type { Pace } from '#lib/server/pace.ts';
	import { niceTop } from '../axis.ts';

	let { pace, monthName }: { pace: Pace; monthName: string } = $props();

	let W = $state(800);
	const H = 240;
	const TOP = 12;
	const BOTTOM = 24;
	const LEFT = 56;

	const budgetOn = (day: number) =>
		pace.budget === null ? null : Math.round((pace.budget * day) / pace.days);

	const chart = $derived.by(() => {
		const values = [...pace.spentByDay, ...(pace.usualByDay ?? []), pace.budget ?? 0, 0];
		const hi = Math.max(...values);
		const lo = Math.min(...values);
		const top = niceTop(Math.max(hi, 100));
		const bottom = lo < 0 ? -niceTop(-lo) : 0;
		// Day d's spending is drawn at the end of that day: x of day 0 is the month's start.
		const x = (day: number) => LEFT + (day / pace.days) * (W - LEFT - 8);
		const y = (v: number) => TOP + ((top - v) / (top - bottom)) * (H - TOP - BOTTOM);
		const path = (vals: number[]) =>
			[`${x(0).toFixed(1)},${y(0).toFixed(1)}`]
				.concat(vals.map((v, i) => `${x(i + 1).toFixed(1)},${y(v).toFixed(1)}`))
				.join(' ');
		const ticks = bottom < 0 ? [bottom, 0, top / 2, top] : [0, top / 2, top];
		const step = pace.days > 20 && W < 520 ? 7 : 5;
		const days = [
			1,
			...Array.from({ length: pace.days }, (_, i) => i + 1).filter((d) => d % step === 0)
		];
		return {
			x,
			y,
			ticks,
			days,
			spent: path(pace.spentByDay),
			usual: pace.usualByDay ? path(pace.usualByDay) : null
		};
	});

	let hover: number | null = $state(null);
	function onMove(e: PointerEvent) {
		const box = (e.currentTarget as SVGElement).getBoundingClientRect();
		const px = ((e.clientX - box.left) / box.width) * W;
		const day = Math.round(((px - LEFT) / (W - LEFT - 8)) * pace.days);
		hover = Math.min(pace.days, Math.max(1, day));
	}
	const short = (c: number) => formatMoney(c).replace(/\.00$/, '');
</script>

<div class="plot" bind:clientWidth={W}>
	<svg
		viewBox="0 0 {W} {H}"
		role="img"
		aria-label="Everyday spending in {monthName}, day by day, against the budget"
		onpointermove={onMove}
		onpointerleave={() => (hover = null)}
	>
		{#each chart.ticks as t (t)}
			<line x1={LEFT} x2={W} y1={chart.y(t)} y2={chart.y(t)} class="grid" class:zero={t === 0} />
			<text x={LEFT - 8} y={chart.y(t) + 4} class="tick">{short(t)}</text>
		{/each}
		{#each chart.days as d (d)}
			<text x={chart.x(d)} y={H - 6} class="day">{d}</text>
		{/each}
		{#if chart.usual}<polyline points={chart.usual} class="usual" />{/if}
		{#if pace.budget !== null}
			<line
				x1={chart.x(0)}
				y1={chart.y(0)}
				x2={chart.x(pace.days)}
				y2={chart.y(pace.budget)}
				class="budget"
			/>
		{/if}
		<polyline points={chart.spent} class="spent" />
		{#if pace.through > 0}
			<circle
				cx={chart.x(pace.through)}
				cy={chart.y(pace.spentByDay[pace.through - 1])}
				r="4.5"
				class="dot"
			/>
		{/if}
		{#if hover !== null}
			<line x1={chart.x(hover)} x2={chart.x(hover)} y1={TOP} y2={H - BOTTOM} class="cursor" />
		{/if}
	</svg>
	{#if hover !== null}
		{@const spent = hover <= pace.through ? pace.spentByDay[hover - 1] : null}
		{@const budget = budgetOn(hover)}
		{@const usual = pace.usualByDay?.[hover - 1] ?? null}
		<div class="tip" style:left="{Math.min(W - 180, Math.max(0, chart.x(hover) - 90))}px">
			<strong>{monthName.split(' ')[0].slice(0, 3)} {hover}</strong>
			{#if spent !== null}<span>Spent {formatMoney(spent)}</span>{/if}
			{#if budget !== null}<span class="muted">Budget {formatMoney(budget)}</span>{/if}
			{#if usual !== null}<span class="muted">Usual {formatMoney(usual)}</span>{/if}
		</div>
	{/if}
</div>
<div class="legend">
	<span><i class="key spent"></i>Spent</span>
	{#if pace.budget !== null}<span><i class="key budget"></i>Budget</span>{/if}
	{#if pace.usualByDay}<span><i class="key usual"></i>Usual months</span>{/if}
</div>

<style>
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
	.grid.zero {
		stroke: var(--text-2);
		stroke-opacity: 0.5;
	}
	.tick,
	.day {
		font-size: 11px;
		fill: var(--text-2);
		font-family: var(--font);
	}
	.tick {
		text-anchor: end;
	}
	.day {
		text-anchor: middle;
	}
	.budget {
		stroke: var(--series-1);
		stroke-width: 2;
	}
	.usual {
		fill: none;
		stroke: var(--text-2);
		stroke-width: 1.5;
		stroke-dasharray: 4 4;
		stroke-opacity: 0.6;
	}
	.spent {
		fill: none;
		stroke: var(--accent);
		stroke-width: 3;
		stroke-linejoin: round;
	}
	.dot {
		fill: var(--accent);
		stroke: var(--surface);
		stroke-width: 2;
	}
	.cursor {
		stroke: var(--text-2);
		stroke-dasharray: 3 3;
	}
	.tip {
		position: absolute;
		top: 0;
		width: 180px;
		display: grid;
		padding: 6px 10px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
		font-size: 0.85rem;
		pointer-events: none;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 18px;
		margin-top: 8px;
		font-size: 0.85rem;
		color: var(--text-2);
	}
	.legend span {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.key {
		display: inline-block;
		width: 18px;
		height: 0;
		border-top: 3px solid var(--accent);
	}
	.key.budget {
		border-top: 2px solid var(--series-1);
	}
	.key.usual {
		border-top: 2px dashed var(--text-2);
	}
</style>
