<script lang="ts">
	import AccountTiles from './AccountTiles.svelte';
	import Segmented from '../Segmented.svelte';
	import { enhance } from '$app/forms';
	import { keepPage, type FormState } from '#lib/forms.ts';
	import { plainAmount, shortDate } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import type { NetWorthLine } from '#lib/server/networth.ts';
	import { SvelteSet } from 'svelte/reactivity';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const ui: FormState = $state({ busy: false, problem: null });
	const keep = keepPage(ui, (action, ok) => {
		if (ok && action.searchParams.has('/updateBalance')) updating = null;
	});

	const n = $derived(data.now);
	/** The second total only shows while some account is left out of it. */
	const second = $derived(n.groups.some((g) => g.lines.some((l) => l.leaveOut)));
	const points = $derived(data.history);
	const whole = (c: number) => formatMoney(Math.round(c / 100) * 100).replace(/\.00$/, '');

	// The chart.
	const RANGES = [
		['1m', '1 month'],
		['3m', '3 months'],
		['6m', '6 months'],
		['ytd', 'YTD'],
		['1y', '1 year'],
		['3y', '3 years'],
		['all', 'All']
	] as const;
	type Range = (typeof RANGES)[number][0];
	let range: Range = $state('all');
	// The range picked last is remembered on this device.
	$effect(() => {
		const kept = localStorage.getItem('tanuki.nwRange');
		if (RANGES.some(([r]) => r === kept)) range = kept as Range;
	});
	function pickRange(r: Range) {
		range = r;
		try {
			localStorage.setItem('tanuki.nwRange', r);
		} catch {
			/* not remembered */
		}
	}
	/** The first day a range covers. */
	function rangeStart(r: Range, today: string): string | null {
		const [y, m, d] = today.split('-').map(Number);
		const back = (years: number, months: number) => {
			const total = y * 12 + (m - 1) - months - 12 * years;
			const ny = Math.floor(total / 12);
			const nm = (total % 12) + 1;
			const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
			return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
		};
		if (r === '1m') return back(0, 1);
		if (r === '3m') return back(0, 3);
		if (r === '6m') return back(0, 6);
		if (r === 'ytd') return `${y}-01-01`;
		if (r === '1y') return back(1, 0);
		if (r === '3y') return back(3, 0);
		return null;
	}
	/** Where the range starts: the last point on or before its first day, so lines cover it. */
	const startAt = $derived.by(() => {
		const from = rangeStart(range, data.today);
		return from
			? Math.max(
					0,
					points.findLastIndex((p) => p.date <= from)
				)
			: 0;
	});
	const shown = $derived(points.slice(startAt));
	const chartDates = $derived(points.map((p) => p.date));
	/** "Since": the first point of the range picked for the chart. */
	const previous = $derived(shown.length > 1 ? shown[0] : null);
	const change = $derived(previous ? n.total - previous.total : null);
	/** Groups that can be drawn (in their order, which fixes their colours), and those shown. */
	const groupNames = $derived(n.groups.filter((g) => g.lines.length).map((g) => g.name));
	const groupColor = (name: string) => {
		const i = groupNames.indexOf(name);
		return i >= 0 && i < 6 ? `var(--series-${i + 1})` : 'var(--series-other)';
	};
	const hidden = new SvelteSet<string>();
	$effect(() => {
		try {
			for (const g of JSON.parse(localStorage.getItem('tanuki.nwHidden') ?? '[]')) hidden.add(g);
		} catch {
			/* nothing remembered */
		}
	});
	function toggle(name: string) {
		if (hidden.has(name)) hidden.delete(name);
		else hidden.add(name);
		try {
			localStorage.setItem('tanuki.nwHidden', JSON.stringify([...hidden]));
		} catch {
			/* not remembered */
		}
	}
	const shownGroups = $derived(groupNames.filter((g) => !hidden.has(g)));

	/** The chart is drawn at the width it's shown at, so lines and dots keep their shape. */
	let W = $state(800);
	const H = 220;
	const PAD = 8;
	const chart = $derived.by(() => {
		if (shown.length < 2) return null;
		const t = (d: string) => Date.parse(d);
		const t0 = t(shown[0].date);
		const t1 = t(shown.at(-1)!.date);
		const values = shown.flatMap((p) => [
			p.total,
			...(second ? [p.withoutLeftOut] : []),
			...shownGroups.map((g) => p.groups[g] ?? 0)
		]);
		// Fitted to what's shown (not from $0), so a month's change is visible; a little room
		// above and below.
		const min = Math.min(...values);
		const max = Math.max(...values);
		const room = (max - min || Math.abs(max) || 1) * 0.06;
		const lo = min - room;
		const hi = max + room;
		const x = (d: string) => PAD + ((t(d) - t0) / (t1 - t0 || 1)) * (W - 2 * PAD);
		const y = (v: number) => H - PAD - ((v - lo) / (hi - lo || 1)) * (H - 2 * PAD);
		const line = (f: (p: (typeof shown)[number]) => number) =>
			shown.map((p) => `${x(p.date).toFixed(1)},${y(f(p)).toFixed(1)}`).join(' ');
		const groups = shownGroups.map((g) => ({ name: g, points: line((p) => p.groups[g] ?? 0) }));
		return {
			x,
			y,
			total: line((p) => p.total),
			kept: line((p) => p.withoutLeftOut),
			groups,
			lo,
			hi,
			/** The highest net worth in the range. */
			top: Math.max(...shown.map((p) => p.total))
		};
	});
	let hover: number | null = $state(null);
	function onMove(e: PointerEvent) {
		if (!chart) return;
		const box = (e.currentTarget as SVGElement).getBoundingClientRect();
		const px = ((e.clientX - box.left) / box.width) * W;
		let best = 0;
		shown.forEach((p, i) => {
			if (Math.abs(chart.x(p.date) - px) < Math.abs(chart.x(shown[best].date) - px)) best = i;
		});
		hover = best;
	}

	// Updating a balance by hand, and arranging groups.
	let updating: number | null = $state(null);
	let arranging = $state(false);
	const groupOfLine = (l: NetWorthLine) => n.groups.find((g) => g.lines.includes(l))!.id;
</script>

<svelte:head><title>Net worth · Tanuki</title></svelte:head>

{#if ui.problem}<p class="error" role="alert">{ui.problem}</p>{/if}
{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}

<div class="cards">
	<div class="card">
		<span class="label">Net worth today</span>
		<strong class="big num" class:neg={n.total < 0}>{formatMoney(n.total)}</strong>
		{#if change !== null && previous}
			<span class:up={change >= 0} class:down={change < 0}
				>{change >= 0 ? '+' : '−'}{formatMoney(Math.abs(change))} since {shortDate(
					previous.date,
					data.today
				)}</span
			>
		{/if}
	</div>
	{#if second}
		<div class="card">
			<span class="label">{n.leaveOutLabel}</span>
			<strong class="big num">{formatMoney(n.withoutLeftOut)}</strong>
		</div>
	{/if}
	{#each n.groups.filter((g) => g.sharePct !== null && g.lines.length) as g (g.id)}
		<div class="card">
			<span class="label">{g.name}</span>
			<strong class="big num">{formatMoney(g.total)}</strong>
			<span class="muted"
				>Your {g.sharePct}%: {formatMoney(Math.round((g.total * g.sharePct!) / 100))}</span
			>
		</div>
	{/each}
</div>

{#if chart}
	<div class="card chart">
		<div class="chart-head">
			<span class="legend"
				><span class="key"><i class="sw total"></i> Net worth</span>{#if second}
					<span class="key"><i class="sw kept"></i> {n.leaveOutLabel}</span>{/if}
				{#each groupNames as g (g)}
					<button
						type="button"
						class="key toggle"
						aria-pressed={!hidden.has(g)}
						title={hidden.has(g) ? `Show ${g}` : `Hide ${g}`}
						onclick={() => toggle(g)}
						><i class="sw" style:border-top-color={groupColor(g)}></i> {g}</button
					>
				{/each}
			</span>
			<Segmented
				label="Range"
				current={range}
				choices={RANGES.map(([key, label]) => ({ key, label }))}
				onpick={(r) => pickRange(r as Range)}
			/>
		</div>
		<div class="plot" bind:clientWidth={W}>
			<svg
				viewBox="0 0 {W} {H}"
				role="img"
				aria-label="Net worth over time"
				onpointermove={onMove}
				onpointerleave={() => (hover = null)}
			>
				{#if chart.lo < 0 && chart.hi > 0}
					<line x1="0" x2={W} y1={chart.y(0)} y2={chart.y(0)} class="zero" />
				{/if}
				{#each chart.groups as g (g.name)}
					<polyline points={g.points} class="group-line" style:stroke={groupColor(g.name)} />
				{/each}
				{#if second}<polyline points={chart.kept} class="kept" />{/if}
				<polyline points={chart.total} class="total" />
				{#if hover !== null}
					{@const p = shown[hover]}
					<line x1={chart.x(p.date)} x2={chart.x(p.date)} y1="0" y2={H} class="cursor" />
					{#each shownGroups as g (g)}
						<circle
							cx={chart.x(p.date)}
							cy={chart.y(p.groups[g] ?? 0)}
							r="3.5"
							class="gdot"
							style:fill={groupColor(g)}
						/>
					{/each}
					<circle cx={chart.x(p.date)} cy={chart.y(p.total)} r="4" class="dot" />
				{/if}
			</svg>
		</div>
		<div class="readout">
			{#if hover !== null}
				{@const p = shown[hover]}
				<strong>{shortDate(p.date, '0000')}</strong> · net worth {formatMoney(p.total)}
				{#if second}· {n.leaveOutLabel} {formatMoney(p.withoutLeftOut)}{/if}
				{#if p.imported}<span class="muted">(imported)</span>{/if}
				{#if shownGroups.length}
					<span class="group-values">
						{#each shownGroups as g (g)}
							<span
								><i style:background={groupColor(g)}></i>{g} {formatMoney(p.groups[g] ?? 0)}</span
							>
						{/each}
					</span>
				{/if}
			{:else}
				<span class="muted"
					>{shortDate(shown[0].date, '0000')} to today · highest {whole(chart.top)} · point at the chart
					for a date</span
				>
			{/if}
		</div>
	</div>
{/if}

{#if data.accounts.length}
	<AccountTiles
		groups={n.groups}
		accounts={data.accounts}
		dates={chartDates}
		from={startAt}
		today={data.today}
		color={groupColor}
		leaveOutLabel={n.leaveOutLabel}
		{extra}
	/>
{/if}

{#snippet extra(l: NetWorthLine)}
	{#if l.byHand && l.accountId}
		{#if updating === l.accountId}
			<form method="POST" action="?/updateBalance" use:enhance={keep} class="update">
				<input type="hidden" name="account" value={l.accountId} />
				<label
					>Balance <input
						class="amount"
						name="balance"
						inputmode="decimal"
						value={plainAmount(l.amount)}
						required
					/></label
				>
				<label>On <input type="date" name="date" value={data.today} required /></label>
				<span class="update-buttons">
					<button class="primary" disabled={ui.busy}>Save</button>
					<button type="button" onclick={() => (updating = null)}>Cancel</button>
				</span>
			</form>
		{:else}
			<button type="button" class="link update-link" onclick={() => (updating = l.accountId)}
				>Update balance</button
			>
		{/if}
	{/if}
{/snippet}

<div class="setup">
	<button
		type="button"
		class="link"
		aria-expanded={arranging}
		onclick={() => (arranging = !arranging)}
		>{arranging ? 'Done arranging' : 'Arrange groups'}</button
	>
</div>

{#if arranging}
	<div class="groups">
		{#each n.groups as g, gi (g.id)}
			<section class="card group">
				<div class="arrange-group">
					<form method="POST" action="?/saveGroup" use:enhance={keep} class="inline">
						<input type="hidden" name="group" value={g.id} />
						<input name="name" value={g.name} aria-label="Group name" required />
						<label
							>your share <input
								class="pct"
								name="share"
								inputmode="numeric"
								value={g.sharePct ?? ''}
								placeholder="—"
							/>%</label
						>
						<button disabled={ui.busy}>Save</button>
					</form>
					<form method="POST" action="?/moveGroup" use:enhance={keep} class="inline">
						<input type="hidden" name="group" value={g.id} />
						<button name="step" value="-1" disabled={gi === 0} aria-label="Move up">↑</button>
						<button name="step" value="1" aria-label="Move down">↓</button>
					</form>
				</div>
				<ul>
					{#each g.lines as l (l.accountId ?? l.name)}
						<li>
							<span class="name">{l.name}</span>
							{#if l.accountId}
								<form method="POST" action="?/arrange" use:enhance={keep} class="inline">
									<input type="hidden" name="account" value={l.accountId} />
									<select
										name="group"
										value={String(groupOfLine(l))}
										onchange={(e) => e.currentTarget.form?.requestSubmit()}
										aria-label="Group for {l.name}"
									>
										{#each data.groups as o (o.id)}<option value={String(o.id)}>{o.name}</option
											>{/each}
									</select>
									<label class="small"
										><input
											type="checkbox"
											name="leaveOut"
											checked={l.leaveOut}
											onchange={(e) => e.currentTarget.form?.requestSubmit()}
										/>
										leave out of “{n.leaveOutLabel}”</label
									>
								</form>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	</div>
	<div class="card arrange-more">
		<form method="POST" action="?/addGroup" use:enhance={keep} class="inline">
			<input name="name" placeholder="New group name" aria-label="New group name" required />
			<button disabled={ui.busy}>Add group</button>
		</form>
		<form method="POST" action="?/leaveOutLabel" use:enhance={keep} class="inline">
			<label>Second total's name <input name="label" value={n.leaveOutLabel} required /></label>
			<button disabled={ui.busy}>Save</button>
		</form>
	</div>
{/if}

{#if data.historyLines.length}
	{@const counted = n.groups.flatMap((g) => g.lines).filter((l) => l.accountId !== null)}
	{@const unlinked = data.historyLines.filter((l) => l.accountId === null && l.guess !== null)}
	<details
		class="card old-lines"
		open={unlinked.length > 0 && data.historyLines.every((l) => l.accountId === null)}
	>
		<summary>
			Older history
			<span class="small">
				{#if data.historyLines.some((l) => l.accountId !== null)}
					{data.historyLines.filter((l) => l.accountId !== null).length} of {data.historyLines
						.length} lines linked to accounts
				{:else}
					Link it to your accounts so their charts go back further
				{/if}
			</span>
		</summary>
		<p class="small">
			Each line is a figure from the history you imported. Linked to an account, it fills in that
			account's chart before Tanuki's first record of it. Suggestions are accounts whose balance was
			the same on the line's last date.
		</p>
		<form method="POST" action="?/linkHistory" use:enhance={keep}>
			<ul>
				{#each data.historyLines as l (l.line)}
					{@const suggested = l.accountId === null && l.guess !== null}
					<li>
						<input type="hidden" name="line" value={l.line} />
						<span class="old-name">{l.line}</span>
						<span class="small old-when"
							><span class="num">{formatMoney(l.lastAmount)}</span> on {shortDate(
								l.last,
								data.today
							)}</span
						>
						<select name="account" aria-label="Account for {l.line}">
							<option value="" selected={(l.accountId ?? l.guess) === null}>Not linked</option>
							{#each counted as a (a.accountId)}
								<option value={a.accountId} selected={(l.accountId ?? l.guess) === a.accountId}
									>{a.name}</option
								>
							{/each}
						</select>
						<span class="tag-slot"
							>{#if suggested}<span class="suggest">Suggested</span>{/if}</span
						>
					</li>
				{/each}
			</ul>
			<button disabled={ui.busy}>Save links</button>
		</form>
	</details>
{/if}

<style>
	.error {
		color: var(--negative);
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 12px;
		margin-bottom: 14px;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 14px 16px;
	}
	.label {
		display: block;
		color: var(--text-2);
		font-size: 0.85rem;
	}
	.big {
		display: block;
		font-size: 1.7rem;
		text-align: left;
		margin: 2px 0 4px;
	}
	.up {
		color: var(--positive);
		font-size: 0.9rem;
	}
	.down {
		color: var(--negative);
		font-size: 0.9rem;
	}
	.chart {
		margin-bottom: 14px;
	}
	.chart-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
		margin-bottom: 6px;
		font-size: 0.85rem;
		color: var(--text-2);
	}
	.legend {
		display: inline-flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 10px;
	}
	.sw {
		display: inline-block;
		width: 18px;
		height: 0;
		border-top: 2.5px solid var(--text);
	}
	.sw.kept {
		border-top: 2px dashed var(--text-2);
	}
	svg {
		display: block;
		width: 100%;
		height: 220px;
		touch-action: pan-y;
	}
	polyline {
		fill: none;
		stroke-linejoin: round;
		vector-effect: non-scaling-stroke;
	}
	polyline.total {
		stroke: var(--text);
		stroke-width: 2.5;
	}
	polyline.kept {
		stroke: var(--text-2);
		stroke-width: 1.5;
		stroke-dasharray: 5 4;
	}
	.zero {
		stroke: var(--line);
		vector-effect: non-scaling-stroke;
	}
	.cursor {
		stroke: var(--text-2);
		stroke-width: 1;
		vector-effect: non-scaling-stroke;
	}
	.dot {
		fill: var(--text);
		stroke: var(--surface);
		stroke-width: 2;
	}
	.readout {
		font-size: 0.88rem;
		min-height: 1.4em;
		margin-top: 6px;
	}
	.groups {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
		gap: 12px;
		align-items: start;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li {
		display: flex;
		align-items: baseline;
		gap: 10px;
		padding: 5px 0;
		border-top: 1px solid var(--line);
		font-size: 0.93rem;
	}
	li .name {
		flex: 1;
		min-width: 0;
	}
	.setup {
		display: flex;
		justify-content: flex-end;
		margin: 24px 0 8px;
		padding-top: 12px;
		border-top: 1px solid var(--line);
	}
	.update {
		display: grid;
		gap: 6px;
		margin-top: 8px;
		font-size: 0.85rem;
	}
	.update label {
		display: grid;
		gap: 2px;
		color: var(--text-2);
	}
	.update .amount {
		width: 100%;
	}
	.update-buttons {
		display: flex;
		gap: 6px;
	}
	/* Its text lines up with the tile's; the padding is for the hover background. */
	button.update-link {
		margin: 4px 0 0 -8px;
		font-size: 0.85rem;
	}
	.inline {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.arrange-group {
		display: flex;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px;
		margin-bottom: 6px;
	}
	.old-lines {
		margin-top: 12px;
	}
	.old-lines summary {
		cursor: pointer;
		font-weight: 600;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 10px;
	}
	.old-lines summary .small {
		font-weight: 400;
	}
	.old-lines p {
		max-width: 62ch;
		margin: 8px 0 4px;
	}
	.old-lines ul {
		list-style: none;
		margin: 0 0 12px;
		padding: 0;
	}
	.old-lines li {
		display: grid;
		grid-template-columns: minmax(8em, 1fr) minmax(10em, 1.2fr) minmax(12em, 1.4fr) 6em;
		align-items: center;
		gap: 4px 12px;
		padding: 6px 0;
		border-top: 1px solid var(--line);
	}
	.old-name {
		font-weight: 500;
	}
	.suggest {
		font-size: 0.78rem;
		color: var(--accent);
	}
	@media (max-width: 640px) {
		.old-lines li {
			grid-template-columns: 1fr auto;
		}
		.old-lines select {
			grid-column: 1;
		}
	}
	.arrange-more {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 12px;
		margin-top: 12px;
	}
	input,
	select,
	button {
		font: inherit;
		color: var(--text);
	}
	input:not([type='checkbox']),
	select {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		padding: 4px 8px;
	}
	.amount {
		width: 120px;
		text-align: right;
	}
	.pct {
		width: 48px;
		text-align: right;
	}
	.small {
		font-size: 0.82rem;
		color: var(--text-2);
	}
	button {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 5px 12px;
		cursor: pointer;
	}
	.primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--surface);
	}
	.link {
		border: none;
		background: none;
		padding: 3px 8px;
		border-radius: 6px;
		color: var(--accent);
		font-size: 0.88rem;
		font-weight: 500;
		text-decoration: none;
	}
	.link:hover:not(:disabled) {
		background: var(--accent-soft);
	}
	.group-line {
		fill: none;
		stroke-width: 2;
		stroke-linejoin: round;
		opacity: 0.9;
	}
	.gdot {
		stroke: var(--surface);
		stroke-width: 2;
	}
	.key {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.toggle {
		font: inherit;
		color: var(--text);
		background: none;
		border: 1px solid transparent;
		border-radius: 999px;
		padding: 1px 8px;
		cursor: pointer;
	}
	.toggle:hover {
		border-color: var(--line);
	}
	.toggle[aria-pressed='false'] {
		color: var(--text-2);
		text-decoration: line-through;
	}
	.toggle[aria-pressed='false'] .sw {
		opacity: 0.3;
	}
	.group-values {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		margin-top: 4px;
	}
	.group-values span {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}
	.group-values i {
		width: 8px;
		height: 8px;
		border-radius: 2px;
	}
</style>
