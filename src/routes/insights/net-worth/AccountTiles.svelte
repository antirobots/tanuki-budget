<script lang="ts">
	/**
	 * What net worth is made of, group by group: every account as its own small chart (small
	 * multiples). Balances run from a $40 wallet to a mortgage, so one shared scale would
	 * flatten most of them; each is scaled to itself and follows the range picked for the main
	 * chart. Up is always better for net worth: a debt being paid down rises toward zero. Lines
	 * that aren't accounts (what a partner owes) show their amount without a chart.
	 */
	import type { Snippet } from 'svelte';
	import { shortDate } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import type { NetWorthGroup, NetWorthLine } from '#lib/server/networth.ts';

	interface Series {
		id: number;
		name: string;
		group: string;
		values: (number | null)[];
	}
	interface Props {
		groups: NetWorthGroup[];
		accounts: Series[];
		/** The chart's dates, all of them (same length as each account's values). */
		dates: string[];
		/** Where the picked range starts in `dates`. */
		from: number;
		today: string;
		color: (group: string) => string;
		leaveOutLabel: string;
		/** Under a line's chart: its "Update" for balances kept by hand. */
		extra?: Snippet<[NetWorthLine]>;
	}
	let { groups, accounts, dates, from, today, color, leaveOutLabel, extra }: Props = $props();

	const W = 100;
	const H = 40;

	/** One account's points in the range, placed by date (days aren't evenly spaced). */
	const tiles = $derived(
		accounts.map((a) => {
			const pts = dates
				.slice(from)
				.map((d, i) => ({ d, v: a.values[from + i] }))
				.filter((p): p is { d: string; v: number } => p.v !== null);
			if (pts.length < 2) return { a, pts, line: '', area: '', x: () => 0, y: () => 0 };
			const t0 = Date.parse(pts[0].d);
			const t1 = Date.parse(pts.at(-1)!.d);
			const lo = Math.min(...pts.map((p) => p.v));
			const hi = Math.max(...pts.map((p) => p.v));
			const x = (d: string) => ((Date.parse(d) - t0) / (t1 - t0 || 1)) * W;
			// Flat accounts sit in the middle rather than on an edge.
			const y = (v: number) => (hi === lo ? H / 2 : 2 + ((hi - v) / (hi - lo)) * (H - 4));
			const line = pts.map((p) => `${x(p.d).toFixed(2)},${y(p.v).toFixed(2)}`).join(' ');
			return { a, pts, line, area: `0,${H} ${line} ${W},${H}`, x, y };
		})
	);
	const byId = $derived(new Map(tiles.map((t) => [t.a.id, t])));
	const stale = (l: NetWorthLine) =>
		!!l.updatedOn && Date.parse(today) - Date.parse(l.updatedOn) > 31 * 86_400_000;

	/** The point being read off a tile, by account. */
	let reading: { id: number; i: number } | null = $state(null);
	function read(e: PointerEvent, tile: (typeof tiles)[number]) {
		const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const px = ((e.clientX - box.left) / box.width) * W;
		let best = 0;
		tile.pts.forEach((p, i) => {
			if (Math.abs(tile.x(p.d) - px) < Math.abs(tile.x(tile.pts[best].d) - px)) best = i;
		});
		reading = { id: tile.a.id, i: best };
	}
	const signed = (c: number) => `${c >= 0 ? '+' : '−'}${formatMoney(Math.abs(c))}`;
</script>

<section class="accounts" aria-labelledby="each-account">
	<h2 id="each-account">Each account</h2>
	<p class="hint">Each is drawn to its own scale. Point at one to read a date.</p>
	{#each groups.filter((g) => g.lines.length) as g (g.id)}
		<div class="group-head">
			<h3><i style:background={color(g.name)}></i>{g.name}</h3>
			<span class="group-total">
				<strong class="num">{formatMoney(g.total)}</strong>
				{#if g.sharePct !== null}
					<span class="share"
						>your {g.sharePct}%: {formatMoney(Math.round((g.total * g.sharePct) / 100))}</span
					>
				{/if}
			</span>
		</div>
		<ul>
			{#each g.lines as l (l.accountId ?? l.name)}
				{@const tile = l.accountId === null ? undefined : byId.get(l.accountId)}
				{@const first = tile?.pts[0]}
				{@const r = tile && reading?.id === tile.a.id ? tile.pts[reading.i] : null}
				<li style:--c={color(g.name)}>
					{#if l.accountId}
						<a href="/accounts/{l.accountId}" class="name" title={l.name}>{l.name}</a>
					{:else}
						<span class="name" title={l.name}>{l.name}</span>
					{/if}
					<span class="num now">{formatMoney(l.amount)}</span>
					{#if tile && first && tile.pts.length >= 2}
						<div
							class="spark"
							role="img"
							aria-label="{l.name}: {formatMoney(first.v)} on {shortDate(
								first.d,
								today
							)}, {formatMoney(l.amount)} now"
							onpointermove={(e) => read(e, tile)}
							onpointerleave={() => (reading = null)}
						>
							<svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
								<polygon points={tile.area} class="area" />
								<polyline points={tile.line} class="line" />
							</svg>
							{#if r}
								<span class="dot" style:left="{tile.x(r.d)}%" style:top="{(tile.y(r.v) / H) * 100}%"
								></span>
							{/if}
						</div>
						<p class="change">
							{#if r}
								<span class="num">{formatMoney(r.v)}</span> on {shortDate(r.d, today)}
							{:else}
								{@const now = tile.pts.at(-1)!.v}
								<span class:up={now > first.v} class:down={now < first.v} class="num"
									>{now === first.v ? 'No change' : signed(now - first.v)}</span
								>
								since {shortDate(first.d, today)}
							{/if}
						</p>
					{:else}
						<p class="change muted">
							{l.accountId === null
								? 'Not an account, so no chart'
								: 'No history in this range yet'}
						</p>
					{/if}
					{#if (l.byHand && l.updatedOn) || l.leaveOut}
						<p class="meta">
							{#if l.byHand && l.updatedOn}<span class:stale={stale(l)}
									>Updated {shortDate(l.updatedOn, today)}</span
								>{/if}
							{#if l.leaveOut}<span>Not in “{leaveOutLabel}”</span>{/if}
						</p>
					{/if}
					{@render extra?.(l)}
				</li>
			{/each}
		</ul>
	{/each}
</section>

<style>
	.accounts {
		margin: 28px 0 8px;
	}
	h2 {
		font-size: 1.05rem;
		margin: 0;
	}
	.hint {
		margin: 2px 0 6px;
		font-size: 0.85rem;
		color: var(--text-2);
	}
	.group-head {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 2px 12px;
		margin: 22px 0 2px;
	}
	h3 {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0;
		font-size: 0.95rem;
		font-weight: 600;
	}
	.group-total {
		display: flex;
		align-items: baseline;
		gap: 10px;
	}
	.group-total strong {
		font-size: 0.95rem;
	}
	.share {
		font-size: 0.82rem;
		color: var(--text-2);
	}
	h3 i {
		width: 10px;
		height: 3px;
		border-radius: 2px;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
		gap: 0 28px;
	}
	/* Two side by side on a phone, so the list isn't a long single column. */
	@media (max-width: 640px) {
		ul {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 0 18px;
		}
		.now {
			font-size: 1rem;
		}
	}
	li {
		padding: 12px 0 10px;
		border-top: 1px solid var(--line);
		min-width: 0;
	}
	.name {
		display: block;
		color: var(--text-2);
		text-decoration: none;
		font-size: 0.9rem;
		font-weight: 500;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}
	.name:hover {
		text-decoration: underline;
	}
	.name:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
		border-radius: 3px;
	}
	.now {
		display: block;
		text-align: left;
		font-size: 1.15rem;
		font-weight: 700;
		margin-top: 1px;
	}
	.spark {
		position: relative;
		height: 44px;
		margin: 8px 0 4px;
		cursor: crosshair;
		touch-action: pan-y;
	}
	.spark svg {
		display: block;
		width: 100%;
		height: 100%;
		overflow: visible;
	}
	.area {
		fill: var(--c);
		opacity: 0.12;
	}
	.line {
		fill: none;
		stroke: var(--c);
		stroke-width: 1.75;
		stroke-linejoin: round;
		vector-effect: non-scaling-stroke;
	}
	.dot {
		position: absolute;
		width: 7px;
		height: 7px;
		margin: -3.5px 0 0 -3.5px;
		border-radius: 50%;
		background: var(--c);
		box-shadow: 0 0 0 2px var(--surface);
		pointer-events: none;
	}
	.change {
		margin: 0;
		font-size: 0.82rem;
		color: var(--text-2);
	}
	.change .num {
		color: var(--text);
		font-weight: 600;
	}
	.change .up {
		color: var(--positive);
	}
	.change .down {
		color: var(--negative);
	}
	.change.muted {
		margin-top: 8px;
	}
	.meta {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 10px;
		margin: 4px 0 0;
		font-size: 0.78rem;
		color: var(--text-2);
	}
	.meta .stale {
		color: var(--warning);
	}
</style>
