<script lang="ts">
	import { shortDate } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import { niceTop } from '../insights/axis.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const f = $derived(data.forecast);
	const today = $derived(f.from);
	const date = (d: string) => shortDate(d, today);

	/** Colour follows the account (its place in the list), never what's shown. */
	const colour = (i: number) => `var(--series-${(i % 6) + 1})`;

	// Tap an account in the legend to hide or show its line (remembered on this device).
	let hidden: number[] = $state([]);
	$effect(() => {
		try {
			hidden = JSON.parse(localStorage.getItem('tanuki.aheadHidden') ?? '[]');
		} catch {
			/* nothing remembered */
		}
	});
	function toggle(id: number) {
		hidden = hidden.includes(id) ? hidden.filter((x) => x !== id) : [...hidden, id];
		try {
			localStorage.setItem('tanuki.aheadHidden', JSON.stringify(hidden));
		} catch {
			/* not remembered */
		}
	}
	const shown = $derived(
		f.accounts.map((a, i) => ({ ...a, i })).filter((a) => !hidden.includes(a.id))
	);
	const names = $derived(new Map(f.accounts.map((a) => [a.id, a.name])));

	let W = $state(800);
	const H = 280;
	const TOP = 12;
	const BOTTOM = 24;
	const LEFT = 56;
	const chart = $derived.by(() => {
		const n = f.dates.length;
		if (n < 2 || !shown.length) return null;
		const values = shown.flatMap((a) => a.days).concat([0]);
		if (f.warnBelow > 0) values.push(f.warnBelow);
		const hi = niceTop(Math.max(...values));
		const lowest = Math.min(...values);
		const lo = lowest < 0 ? -niceTop(-lowest) : 0;
		const x = (i: number) => LEFT + (i / (n - 1)) * (W - LEFT - 8);
		const y = (v: number) => TOP + ((hi - v) / (hi - lo || 1)) * (H - TOP - BOTTOM);
		// Balances change on a day and stay: drawn as steps.
		const path = (days: number[]) =>
			days.map((v, i) => (i === 0 ? `M ${x(0)} ${y(v)}` : `H ${x(i)} V ${y(v)}`)).join(' ');
		const ticks = lo < 0 ? [lo, 0, hi / 2, hi] : [0, hi / 2, hi];
		// The first of each month along the bottom.
		const months = f.dates
			.map((d, i) => ({ d, i }))
			.filter(({ d }, i) => i > 0 && d.endsWith('-01'));
		return { x, y, path, ticks, months };
	});

	let hover: number | null = $state(null);
	function onMove(e: PointerEvent) {
		if (!chart) return;
		const box = (e.currentTarget as SVGElement).getBoundingClientRect();
		const px = ((e.clientX - box.left) / box.width) * W;
		const i = Math.round(((px - LEFT) / (W - LEFT - 8)) * (f.dates.length - 1));
		hover = Math.max(0, Math.min(f.dates.length - 1, i));
	}
	const hoverEvents = $derived(
		hover === null ? [] : f.events.filter((e) => e.date === f.dates[hover!])
	);

	const axis = (v: number) =>
		Math.abs(v) >= 100_000
			? `$${Number((v / 100_000).toFixed(1))}k`
			: formatMoney(v).replace('.00', '');

	/** Upcoming items, grouped by date. */
	const byDate = $derived.by(() => {
		const groups: { date: string; items: typeof f.events }[] = [];
		for (const e of f.events) {
			const g = groups.at(-1);
			if (g && g.date === e.date) g.items.push(e);
			else groups.push({ date: e.date, items: [e] });
		}
		return groups;
	});
	/** "Coming up" opens on the next two weeks; the rest is a tap away. */
	const SOON_DAYS = 14;
	let showAll = $state(false);
	const soonUntil = $derived(
		new Date(Date.parse(today) + SOON_DAYS * 86_400_000).toISOString().slice(0, 10)
	);
	const soon = $derived(byDate.filter((g) => g.date <= soonUntil));
	const listed = $derived(showAll || soon.length === 0 ? byDate : soon);
	const later = $derived(byDate.slice(soon.length).reduce((n, g) => n + g.items.length, 0));
	const warnings = $derived(f.accounts.filter((a) => a.below));
	const quiet = $derived(f.accounts.filter((a) => a.nothingIn));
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

<svelte:head><title>Look ahead · Tanuki</title></svelte:head>

<h1>Look ahead</h1>

{#each warnings as a (a.id)}
	<p class="notice warn" role="status">
		<strong>{a.name}</strong> would drop to
		<strong class="num">{formatMoney(a.below!.balance)}</strong> on {date(a.below!.date)}, below
		your {formatMoney(f.warnBelow)} warning level{a.lowest.balance < a.below!.balance
			? `, and as low as ${formatMoney(a.lowest.balance)} on ${date(a.lowest.date)}`
			: ''}.
	</p>
{/each}
{#if !warnings.length}
	<p class="notice ok" role="status">
		No account drops below {formatMoney(f.warnBelow)} in the next 90 days, from what's scheduled.
	</p>
{/if}

<div class="card">
	<div class="head">
		<span class="muted">Each account's balance, today to {date(f.to)}</span>
	</div>
	{#if chart}
		<div class="plot" bind:clientWidth={W}>
			<svg
				viewBox="0 0 {W} {H}"
				role="img"
				aria-label="Each account's balance over the next 90 days"
				onpointermove={onMove}
				onpointerleave={() => (hover = null)}
			>
				{#each chart.ticks as t (t)}
					<line
						x1={LEFT}
						x2={W}
						y1={chart.y(t)}
						y2={chart.y(t)}
						class="grid"
						class:zero={t === 0}
					/>
					<text x={LEFT - 8} y={chart.y(t) + 4} class="tick">{axis(t)}</text>
				{/each}
				{#if f.warnBelow > 0}
					<line
						x1={LEFT}
						x2={W}
						y1={chart.y(f.warnBelow)}
						y2={chart.y(f.warnBelow)}
						class="warnline"
					/>
					<text x={W - 4} y={chart.y(f.warnBelow) - 5} class="warnlabel"
						>Warn below {axis(f.warnBelow)}</text
					>
				{/if}
				{#each shown as a (a.id)}
					<path d={chart.path(a.days)} class="line" style:stroke={colour(a.i)} />
				{/each}
				{#each chart.months as m (m.d)}
					{@const mo = Number(m.d.slice(5, 7))}
					<text x={chart.x(m.i)} y={H - 6} class="month"
						>{MONTHS[mo - 1]}{mo === 1 ? ` ’${m.d.slice(2, 4)}` : ''}</text
					>
				{/each}
				{#if hover !== null}
					<line x1={chart.x(hover)} x2={chart.x(hover)} y1={TOP} y2={H - BOTTOM} class="cursor" />
					{#each shown as a (a.id)}
						<circle
							cx={chart.x(hover)}
							cy={chart.y(a.days[hover])}
							r="4.5"
							class="dot"
							style:fill={colour(a.i)}
						/>
					{/each}
				{/if}
			</svg>
			{#if hover !== null}
				<div
					class="tip"
					style:left="{Math.min(
						W - 230,
						Math.max(0, chart.x(hover) + (chart.x(hover) > W / 2 ? -240 : 12))
					)}px"
				>
					<strong>{date(f.dates[hover])}</strong>
					{#each shown as a (a.id)}
						<span class="row"
							><i class="key" style:background={colour(a.i)}></i>{a.name}<span class="num"
								>{formatMoney(a.days[hover])}</span
							></span
						>
					{/each}
					{#each hoverEvents as e, k (k)}
						<span class="event muted"
							>{e.payee} {formatMoney(e.amount)}{e.estimated ? ' (estimated)' : ''}</span
						>
					{/each}
				</div>
			{/if}
		</div>
	{:else}
		<p class="muted">Choose an account to show.</p>
	{/if}
	<!-- The summary doubles as the legend: tap an account to hide or show its line. -->
	<table class="summary">
		<thead>
			<tr>
				<th scope="col">Account</th>
				<th scope="col" class="num">In 90 days</th>
				<th scope="col" class="num">Lowest</th>
			</tr>
		</thead>
		<tbody>
			{#each f.accounts as a, i (a.id)}
				<tr class:off={hidden.includes(a.id)}>
					<th scope="row">
						<button
							type="button"
							class="toggle"
							aria-pressed={!hidden.includes(a.id)}
							title={hidden.includes(a.id) ? 'Show its line' : 'Hide its line'}
							onclick={() => toggle(a.id)}
							><i class="key" style:background={colour(i)}></i>{a.name}</button
						>
					</th>
					<td class="num">{formatMoney(a.days.at(-1)!)}</td>
					<td class="num" class:warn={!!a.below}
						>{formatMoney(a.lowest.balance)}<span class="on">{date(a.lowest.date)}</span></td
					>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

{#if quiet.length || f.unknownCards.length}
	<div class="card notes">
		{#each quiet as a (a.id)}
			<p>
				Nothing coming into <a href="/accounts/{a.id}">{a.name}</a> is scheduled, only money going out.
				Add what comes in (pay, transfers, deposits) as scheduled transactions on its page.
			</p>
		{/each}
		{#each f.unknownCards as name (name)}
			<p>{name} hasn't been paid from one of your accounts yet, so its payment isn't estimated.</p>
		{/each}
	</div>
{/if}

<div class="card">
	<h2>Coming up</h2>
	{#if byDate.length}
		<ul class="events">
			{#each listed as g (g.date)}
				<li>
					<span class="when">{date(g.date)}</span>
					<ul>
						{#each g.items as e, k (k)}
							<li>
								<span class="what"
									>{e.payee}
									{#if e.estimated}<span class="tag">estimated</span>{/if}
									{#if e.unchecked}<span class="tag check">not checked yet</span>{/if}</span
								>
								<a class="acct muted" href="/accounts/{e.accountId}">{names.get(e.accountId)}</a>
								<span class="num" class:neg={e.amount < 0}>{formatMoney(e.amount)}</span>
							</li>
						{/each}
					</ul>
				</li>
			{/each}
		</ul>
		{#if later && soon.length}
			<button
				type="button"
				class="more"
				aria-expanded={showAll}
				onclick={() => (showAll = !showAll)}
				>{showAll ? 'Show the next two weeks only' : `Show ${later} more, to ${date(f.to)}`}</button
			>
		{/if}
	{:else}
		<p class="muted">Nothing is scheduled in the next 90 days.</p>
	{/if}
</div>

<div class="card explain">
	<strong>What this counts</strong>
	<p>
		Your scheduled transactions (transfers between your accounts too) and each card's payment,
		estimated: paid in full on your usual day from the account you paid it from last, your share on
		a shared card. Everyday spending that isn't scheduled is left out, so it's a little optimistic.
	</p>
	<p class="muted">
		The warning level is in <a href="/settings">Settings</a>. To change what's coming, change the
		scheduled transactions on each account's page.
	</p>
</div>

<style>
	.notice {
		background: var(--surface);
		border: 1px solid var(--line);
		border-left: 3px solid var(--positive);
		padding: 8px 12px;
		font-size: 0.92rem;
		margin: 0 0 10px;
	}
	.notice.warn {
		border-left-color: var(--warning);
	}
	.key {
		display: inline-block;
		width: 10px;
		height: 10px;
		border-radius: 3px;
		flex: none;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 14px 16px;
		margin-bottom: 16px;
	}
	h2 {
		font-size: 1rem;
		margin: 0 0 8px;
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
	.summary {
		width: 100%;
		border-collapse: collapse;
		margin-top: 12px;
		font-size: 0.9rem;
	}
	.summary thead th {
		font-size: 0.78rem;
		font-weight: 500;
		color: var(--text-2);
		text-align: left;
		padding: 0 0 4px;
	}
	.summary thead th.num {
		text-align: right;
	}
	.summary tbody th,
	.summary td {
		padding: 6px 0;
		border-top: 1px solid var(--line);
		font-weight: 400;
		text-align: left;
	}
	.summary td,
	.summary thead th.num {
		/* Number columns only as wide as they need, side by side on the right. */
		width: 1%;
		text-align: right;
		padding-left: 28px;
		white-space: nowrap;
	}
	@media (max-width: 640px) {
		.summary td,
		.summary thead th.num {
			padding-left: 12px;
		}
	}
	.summary td.warn {
		color: var(--warning);
		font-weight: 600;
	}
	.summary .on {
		display: block;
		font-size: 0.76rem;
		font-weight: 400;
		color: var(--text-2);
	}
	.summary tr.off td {
		color: var(--text-2);
		opacity: 0.6;
	}
	.toggle {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		border: none;
		background: none;
		padding: 4px 6px;
		margin: -4px -6px;
		border-radius: 6px;
		font: inherit;
		color: var(--text);
		cursor: pointer;
		text-align: left;
	}
	.toggle:hover {
		background: var(--surface-2);
	}
	.toggle:focus-visible {
		outline: 2px solid var(--accent);
	}
	.toggle[aria-pressed='false'] {
		color: var(--text-2);
		opacity: 0.6;
	}
	.more {
		margin-top: 10px;
		border: none;
		background: none;
		padding: 4px 0;
		font: inherit;
		font-size: 0.88rem;
		font-weight: 500;
		color: var(--accent);
		cursor: pointer;
	}
	.more:hover {
		text-decoration: underline;
	}
	.toggle[aria-pressed='false'] .key {
		background: transparent !important;
		outline: 1.5px solid var(--text-2);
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
	.grid.zero {
		stroke: var(--text-2);
	}
	.tick,
	.month,
	.warnlabel {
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
	.warnline {
		stroke: var(--warning);
		stroke-width: 1.5;
		stroke-dasharray: 6 4;
	}
	.warnlabel {
		text-anchor: end;
	}
	.line {
		fill: none;
		stroke-width: 2;
		stroke-linejoin: round;
	}
	.cursor {
		stroke: var(--text-2);
		stroke-dasharray: 3 3;
	}
	.dot {
		stroke: var(--surface);
		stroke-width: 2;
	}
	.tip {
		position: absolute;
		top: 0;
		width: 230px;
		display: grid;
		gap: 2px;
		padding: 8px 10px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
		font-size: 0.85rem;
		pointer-events: none;
	}
	.tip .row {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.tip .row .num {
		margin-left: auto;
	}
	.tip .event {
		font-size: 0.8rem;
	}
	.notes p {
		margin: 0 0 6px;
		font-size: 0.9rem;
	}
	.notes p:last-child {
		margin: 0;
	}
	.events,
	.events ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.events > li {
		display: grid;
		grid-template-columns: 118px 1fr;
		gap: 10px;
		padding: 6px 0;
		border-top: 1px solid var(--line);
	}
	.events > li:first-child {
		border-top: none;
	}
	.when {
		color: var(--text-2);
		font-size: 0.9rem;
		padding-top: 1px;
	}
	.events ul li {
		display: grid;
		grid-template-columns: 1fr auto 110px;
		gap: 10px;
		align-items: baseline;
		padding: 1px 0;
	}
	.what {
		min-width: 0;
	}
	.acct {
		font-size: 0.85rem;
		text-decoration: none;
	}
	.acct:hover {
		text-decoration: underline;
	}
	.events .num {
		text-align: right;
	}
	.neg {
		color: var(--text);
	}
	.tag {
		display: inline-block;
		font-size: 0.72rem;
		padding: 0 6px;
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--text-2);
		margin-left: 4px;
		vertical-align: 1px;
	}
	.tag.check {
		background: var(--warning-soft);
	}
	.explain p {
		margin: 6px 0 0;
		font-size: 0.9rem;
		max-width: 70ch;
	}
	@media (max-width: 600px) {
		.events > li {
			grid-template-columns: 1fr;
			gap: 2px;
		}
		.events ul li {
			grid-template-columns: 1fr auto;
		}
		.acct {
			grid-column: 1;
			grid-row: 2;
		}
		.events .num {
			grid-row: 1 / span 2;
			grid-column: 2;
		}
	}
</style>
