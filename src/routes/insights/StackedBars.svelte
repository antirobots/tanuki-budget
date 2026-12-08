<script lang="ts" module>
	export interface BarSeries {
		key: string;
		name: string;
		color: string;
		/** One value per month (positive: drawn up). */
		values: number[];
	}
</script>

<script lang="ts">
	/**
	 * Monthly bars, stacked by series, with a dashed line for the average month. Point at a
	 * month for its breakdown; click a part of a bar for its transactions.
	 */
	import { formatMoney } from '#lib/money.ts';
	import { monthName } from '#lib/period.ts';
	import { scaleTop } from './axis.ts';

	interface Props {
		months: string[];
		series: BarSeries[];
		/** The average month, drawn as a dashed line (null: none). */
		average: number | null;
		onpick: (key: string, month: string) => void;
		label: string;
	}
	let { months, series, average, onpick, label }: Props = $props();

	let W = $state(800);
	const H = 260;
	const TOP = 14;
	const BOTTOM = 26;
	const LEFT = 56;

	const totals = $derived(
		months.map((_, i) => series.reduce((s, x) => s + Math.max(0, x.values[i]), 0))
	);
	const scale = $derived(scaleTop([...totals, average ?? 0]));
	const top = $derived(scale.top);
	const ticks = $derived([0, top / 2, top]);
	/** Values above the top are drawn up to it (the bar is shown cut off). */
	const y = (v: number) => Math.max(TOP, TOP + (1 - v / top) * (H - TOP - BOTTOM));
	const slot = $derived((W - LEFT) / Math.max(1, months.length));
	const bw = $derived(Math.max(6, Math.min(44, slot * 0.62)));
	const x = (i: number) => LEFT + slot * i + (slot - bw) / 2;
	/** Every nth month labelled, so labels don't collide. */
	const every = $derived(Math.max(1, Math.ceil(42 / slot)));
	const axis = (v: number) =>
		v >= 100_000 ? `$${Number((v / 100_000).toFixed(1))}k` : formatMoney(v).replace(/\.00$/, '');

	let hover: number | null = $state(null);
</script>

<div class="wrap" bind:clientWidth={W}>
	<svg viewBox="0 0 {W} {H}" role="img" aria-label={label} onpointerleave={() => (hover = null)}>
		{#each ticks as t (t)}
			<line x1={LEFT} x2={W} y1={y(t)} y2={y(t)} class="grid" />
			<text x={LEFT - 8} y={y(t) + 4} class="tick">{axis(t)}</text>
		{/each}
		{#each months as m, i (m)}
			<!-- The whole column is the hover target (bigger than the bar). -->
			<rect
				x={LEFT + slot * i}
				y={TOP}
				width={slot}
				height={H - TOP - BOTTOM}
				class="col"
				class:lit={hover === i}
				role="presentation"
				onpointerenter={() => (hover = i)}
			/>
			{@const parts = series.filter((s) => s.values[i] > 0)}
			{#each parts as s, j (s.key)}
				{@const below = parts.slice(0, j).reduce((sum, p) => sum + p.values[i], 0)}
				{@const y0 = y(below)}
				{@const y1 = y(below + s.values[i])}
				{@const h = Math.max(0, y0 - y1 - (j < parts.length - 1 ? 2 : 0))}
				<path
					d={j === parts.length - 1
						? `M ${x(i)} ${y0} V ${y1 + Math.min(4, h)} q 0 -${Math.min(4, h)} ${Math.min(4, h)} -${Math.min(4, h)} H ${x(i) + bw - Math.min(4, h)} q ${Math.min(4, h)} 0 ${Math.min(4, h)} ${Math.min(4, h)} V ${y0} Z`
						: `M ${x(i)} ${y0} V ${y0 - h} H ${x(i) + bw} V ${y0} Z`}
					fill={s.color}
					class="part"
					role="button"
					tabindex="-1"
					aria-label="{s.name}, {monthName(m)}: {formatMoney(s.values[i])}"
					onpointerenter={() => (hover = i)}
					onclick={() => onpick(s.key, m)}
					onkeydown={(e) => e.key === 'Enter' && onpick(s.key, m)}
				/>
			{/each}
			{#if totals[i] > top}
				<!-- Cut off: a break across the bar, and what it really was. -->
				<path
					d="M {x(i) - 2} {TOP + 14} l {bw / 3 + 2} -5 l {bw / 3} 5 l {bw / 3 + 2} -5"
					class="break"
				/>
				<text x={x(i) + bw / 2} y={TOP - 3} class="cut">{axis(totals[i])}</text>
			{/if}
			{#if i % every === 0 || i === months.length - 1}
				<text x={LEFT + slot * i + slot / 2} y={H - 8} class="month"
					>{monthName(m, true)}{m.endsWith('-01') || i === 0 ? ` ’${m.slice(2, 4)}` : ''}</text
				>
			{/if}
		{/each}
		{#if average !== null}
			<line x1={LEFT} x2={W} y1={y(average)} y2={y(average)} class="avg" />
			<text x={W - 4} y={y(average) - 6} class="avg-label">average {axis(average)}</text>
		{/if}
	</svg>
	{#if hover !== null}
		{@const i = hover}
		<div
			class="tip"
			style:left="{Math.min(W - 230, Math.max(0, LEFT + slot * i + slot / 2 - 110))}px"
		>
			<strong>{monthName(months[i])}</strong>
			{#each [...series].reverse().filter((s) => s.values[i] !== 0) as s (s.key)}
				<span class="tip-row"
					><i style:background={s.color}></i><span class="tip-name">{s.name}</span><span class="num"
						>{formatMoney(s.values[i])}</span
					></span
				>
			{/each}
			<span class="tip-row total"
				><span class="tip-name">Total</span><span class="num">{formatMoney(totals[i])}</span></span
			>
		</div>
	{/if}
</div>

<style>
	.wrap {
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
		stroke-width: 1;
	}
	.tick,
	.month,
	.avg-label {
		font-size: 11px;
		fill: var(--text-2);
		font-family: var(--font);
	}
	.tick {
		text-anchor: end;
		font-variant-numeric: tabular-nums;
	}
	.month {
		text-anchor: middle;
	}
	.break {
		fill: none;
		stroke: var(--surface);
		stroke-width: 3;
		pointer-events: none;
	}
	.cut {
		font-size: 11px;
		font-weight: 600;
		fill: var(--text);
		text-anchor: middle;
		font-family: var(--font);
	}
	.avg {
		stroke: var(--text);
		stroke-width: 1.5;
		stroke-dasharray: 5 4;
		opacity: 0.7;
		pointer-events: none;
	}
	.avg-label {
		text-anchor: end;
		fill: var(--text);
	}
	.col {
		fill: transparent;
	}
	.col.lit {
		fill: var(--surface-2);
	}
	.part {
		cursor: pointer;
		outline: none;
	}
	.part:hover {
		filter: brightness(1.12);
	}
	.tip {
		position: absolute;
		top: 0;
		width: 220px;
		display: grid;
		gap: 3px;
		padding: 8px 10px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
		font-size: 0.82rem;
		pointer-events: none;
		z-index: 5;
	}
	.tip-row {
		display: grid;
		grid-template-columns: 10px minmax(0, 1fr) auto;
		gap: 6px;
		align-items: center;
	}
	.tip-row i {
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	.tip-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tip-row.total {
		border-top: 1px solid var(--line);
		padding-top: 3px;
		font-weight: 600;
	}
	.tip-row.total .tip-name {
		grid-column: 1 / 3;
	}
</style>
