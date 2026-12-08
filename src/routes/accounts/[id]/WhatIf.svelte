<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { plainAmount, shortDate } from '#lib/format.ts';
	import { formatMoney, parseMoney } from '#lib/money.ts';
	import type { LoanSummary } from '#lib/server/loan.ts';
	import { overLimits, playForward, type Changes, type LoanNow } from '#lib/whatif.ts';

	interface Props {
		summary: LoanSummary;
		today: string;
		submit: SubmitFunction;
		busy: boolean;
	}
	let { summary: s, today, submit, busy }: Props = $props();

	const longDate = (d: string) => shortDate(d, '0000-00-00');
	const loan: LoanNow = $derived({
		owed: s.owed,
		today,
		rateBp: s.rateBp,
		compounding: s.compounding,
		payment: s.payment,
		frequency: s.frequency,
		nextDue: s.nextDue,
		maturityDate: s.maturityDate
	});

	// What's typed (nothing is saved).
	let extra = $state('');
	let payment = $state('');
	let lump = $state('');
	let lumpDate = $state('');
	let yearly = $state(false);
	let rate = $state('');
	function reset() {
		extra = payment = lump = lumpDate = rate = '';
		yearly = false;
	}

	const cents = (typed: string): number | null => {
		if (!typed.trim()) return null;
		try {
			return Math.abs(parseMoney(typed));
		} catch {
			return NaN;
		}
	};
	const problems = $derived.by(() => {
		const out: string[] = [];
		for (const [v, what] of [
			[extra, 'extra each payment'],
			[payment, 'new payment'],
			[lump, 'lump sum']
		] as const)
			if (Number.isNaN(cents(v))) out.push(`“${v}” isn't an amount (${what}).`);
		if (rate.trim() && !(Number(rate) >= 0 && Number(rate) < 100))
			out.push(`“${rate}” isn't a rate. Type it like 4.25.`);
		if (cents(lump) && !lumpDate) out.push('Choose the date of the lump sum.');
		if (cents(lump) && lumpDate && lumpDate <= today)
			out.push('The lump sum needs a date after today.');
		return out;
	});
	const changes: Changes = $derived({
		extra: cents(extra) || 0,
		payment: cents(payment) || null,
		lump: cents(lump) && lumpDate > today ? { date: lumpDate, amount: cents(lump)!, yearly } : null,
		renewalRateBp: rate.trim() && Number(rate) >= 0 ? Math.round(Number(rate) * 100) : null
	});
	const changed = $derived(
		!!(changes.extra || changes.payment || changes.lump || changes.renewalRateBp !== null)
	);

	const base = $derived(playForward(loan));
	const what = $derived(playForward(loan, changes));
	const warnings = $derived(overLimits(loan, changes, s.limits));

	function between(a: string, b: string) {
		const [ya, ma, da] = a.split('-').map(Number);
		const [yb, mb, db] = b.split('-').map(Number);
		let months = (yb - ya) * 12 + (mb - ma) - (db < da ? 1 : 0);
		const later = months < 0;
		months = Math.abs(months);
		const y = Math.floor(months / 12);
		const m = months % 12;
		const parts = [
			y ? `${y} year${y === 1 ? '' : 's'}` : '',
			m ? `${m} month${m === 1 ? '' : 's'}` : ''
		];
		const words = parts.filter(Boolean).join(' ') || 'less than a month';
		return { words, later };
	}
	const sooner = $derived(
		base.paidOffOn && what.paidOffOn ? between(what.paidOffOn, base.paidOffOn) : null
	);
	const saved = $derived(base.interest - what.interest);

	// The chart: balance to payoff, today's plan and the what-if.
	let W = $state(700);
	const H = 220;
	const TOP = 10;
	const BOTTOM = 24;
	const LEFT = 56;
	const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
	const chart = $derived.by(() => {
		const end = [base.points.at(-1)!.date, what.points.at(-1)!.date].sort().at(-1)!;
		const t0 = t(today);
		const t1 = t(end);
		const top = Math.max(1, s.owed);
		const x = (d: string) => LEFT + ((t(d) - t0) / (t1 - t0 || 1)) * (W - LEFT - 8);
		const y = (v: number) => TOP + (1 - v / top) * (H - TOP - BOTTOM);
		const line = (pts: { date: string; balance: number }[]) =>
			pts.map((p) => `${x(p.date).toFixed(1)},${y(p.balance).toFixed(1)}`).join(' ');
		const y0 = Number(today.slice(0, 4));
		const y1 = Number(end.slice(0, 4));
		const step = Math.max(1, Math.ceil(((y1 - y0) * 44) / (W - LEFT)));
		const years: string[] = [];
		for (let yr = y0 + 1; yr <= y1; yr += step) years.push(`${yr}-01-01`);
		return { x, y, top, base: line(base.points), what: line(what.points), years };
	});
	let hover: string | null = $state(null);
	function onMove(e: PointerEvent) {
		const box = (e.currentTarget as SVGElement).getBoundingClientRect();
		const px = ((e.clientX - box.left) / box.width) * W;
		const all = base.points.length >= what.points.length ? base.points : what.points;
		let best = all[0].date;
		for (const p of all)
			if (Math.abs(chart.x(p.date) - px) < Math.abs(chart.x(best) - px)) best = p.date;
		hover = best;
	}
	const balanceOn = (pts: { date: string; balance: number }[], d: string) =>
		[...pts].reverse().find((p) => p.date <= d)?.balance ?? 0;

	let limitsOpen = $state(false);
	const saveLimits: SubmitFunction = (input) => {
		const after = submit(input);
		return async (opts) => {
			if (typeof after === 'function') await after(opts);
			if (opts.result.type === 'success') limitsOpen = false;
		};
	};
</script>

<div class="card whatif">
	<div class="head">
		<h2>What if…</h2>
		{#if changed}<button type="button" class="link" onclick={reset}>Start over</button>{/if}
	</div>
	<p class="hint">
		Try changes and see what they'd do. Nothing here is saved or changes the mortgage.
	</p>

	<div class="fields">
		<label>
			<span>Extra on each payment</span>
			<span class="money">$<input inputmode="decimal" bind:value={extra} placeholder="0.00" /></span
			>
		</label>
		<label>
			<span>New regular payment</span>
			<span class="money"
				>$<input
					inputmode="decimal"
					bind:value={payment}
					placeholder={plainAmount(s.payment)}
				/></span
			>
		</label>
		<label>
			<span>Lump sum</span>
			<span class="money">$<input inputmode="decimal" bind:value={lump} placeholder="0.00" /></span>
		</label>
		<label>
			<span>Lump sum date</span>
			<input type="date" bind:value={lumpDate} min={today} />
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={yearly} />
			<span>Every year on that date</span>
		</label>
		{#if s.maturityDate}
			<label>
				<span>Rate at renewal ({longDate(s.maturityDate)})</span>
				<span class="money"
					><input
						inputmode="decimal"
						bind:value={rate}
						placeholder={(s.rateBp / 100).toFixed(2)}
					/>%</span
				>
			</label>
		{/if}
	</div>

	{#each problems as p (p)}<p class="error" role="alert">{p}</p>{/each}
	{#each warnings as w (w)}<p class="notice" role="status">{w}</p>{/each}

	<table class="compare">
		<thead>
			<tr><th></th><th>Today's plan</th><th>What if</th></tr>
		</thead>
		<tbody>
			<tr>
				<th>Paid off</th>
				<td>{base.paidOffOn ? longDate(base.paidOffOn) : 'Never'}</td>
				<td class="em">
					{what.paidOffOn ? longDate(what.paidOffOn) : 'Never at this payment'}
					{#if changed && sooner && sooner.words !== 'less than a month'}
						<span class="delta" class:worse={sooner.later}
							>{sooner.words} {sooner.later ? 'later' : 'sooner'}</span
						>
					{/if}
				</td>
			</tr>
			<tr>
				<th>Interest from today</th>
				<td class="num">{formatMoney(base.interest)}</td>
				<td class="num em">
					{formatMoney(what.interest)}
					{#if changed && saved !== 0}
						<span class="delta" class:worse={saved < 0}
							>{saved > 0 ? `${formatMoney(saved)} saved` : `${formatMoney(-saved)} more`}</span
						>
					{/if}
				</td>
			</tr>
			{#if s.maturityDate}
				<tr>
					<th>Owed at renewal</th>
					<td class="num"
						>{base.balanceAtRenewal !== null ? formatMoney(base.balanceAtRenewal) : '—'}</td
					>
					<td class="num em"
						>{what.balanceAtRenewal !== null
							? formatMoney(what.balanceAtRenewal)
							: 'Paid off before'}</td
					>
				</tr>
				<tr>
					<th>Payment after renewal</th>
					<td class="num">{formatMoney(s.payment)}</td>
					<td class="num em">
						{formatMoney(what.paymentAfterRenewal ?? changes.payment ?? s.payment)}
						{#if what.paymentAfterRenewal !== null}
							<span class="delta muted">reset to pay off on the same date</span>
						{/if}
					</td>
				</tr>
			{/if}
		</tbody>
	</table>

	<div class="legend">
		<span><i class="key base"></i>Today's plan</span>
		<span><i class="key what"></i>What if</span>
	</div>
	<div class="plot" bind:clientWidth={W}>
		<svg
			viewBox="0 0 {W} {H}"
			role="img"
			aria-label="What's owed until it's paid off: today's plan and the what-if"
			onpointermove={onMove}
			onpointerleave={() => (hover = null)}
		>
			{#each [0, 0.5, 1] as f (f)}
				<line
					x1={LEFT}
					x2={W}
					y1={chart.y(chart.top * f)}
					y2={chart.y(chart.top * f)}
					class="grid"
				/>
				<text x={LEFT - 8} y={chart.y(chart.top * f) + 4} class="tick"
					>${Math.round((chart.top * f) / 100_000)}k</text
				>
			{/each}
			{#if s.maturityDate && s.maturityDate > today}
				<line
					x1={chart.x(s.maturityDate)}
					x2={chart.x(s.maturityDate)}
					y1={TOP}
					y2={H - BOTTOM}
					class="renewal"
				/>
				<text x={chart.x(s.maturityDate) + 4} y={TOP + 10} class="tick start">Renewal</text>
			{/if}
			<polyline points={chart.base} class="line base" />
			<polyline points={chart.what} class="line what" />
			{#each chart.years as d (d)}
				<text x={chart.x(d)} y={H - 6} class="year">{d.slice(0, 4)}</text>
			{/each}
			{#if hover}
				<line x1={chart.x(hover)} x2={chart.x(hover)} y1={TOP} y2={H - BOTTOM} class="cursor" />
				<circle
					cx={chart.x(hover)}
					cy={chart.y(balanceOn(base.points, hover))}
					r="4"
					class="dot base"
				/>
				<circle
					cx={chart.x(hover)}
					cy={chart.y(balanceOn(what.points, hover))}
					r="4"
					class="dot what"
				/>
			{/if}
		</svg>
		{#if hover}
			<div class="tip" style:left="{Math.min(W - 200, Math.max(0, chart.x(hover) - 100))}px">
				<strong>{longDate(hover)}</strong>
				<span class="row"
					><i class="key base"></i>Today's plan
					<span class="num">{formatMoney(balanceOn(base.points, hover))}</span></span
				>
				<span class="row"
					><i class="key what"></i>What if
					<span class="num">{formatMoney(balanceOn(what.points, hover))}</span></span
				>
			</div>
		{/if}
	</div>

	<div class="limits">
		{#if limitsOpen}
			<form method="POST" action="?/loanLimits" use:enhance={saveLimits}>
				<strong>Your lender's prepayment limits</strong>
				<label>
					<span>Lump sums, most a year</span>
					<span class="money"
						>$<input
							name="lump"
							inputmode="decimal"
							value={s.limits.lumpPerYear !== null ? plainAmount(s.limits.lumpPerYear) : ''}
							placeholder="none"
						/></span
					>
				</label>
				<label>
					<span>Payment can go up by</span>
					<span class="money"
						><input
							name="increase"
							inputmode="decimal"
							value={s.limits.increasePct ?? ''}
							placeholder="none"
						/>%</span
					>
				</label>
				<button class="primary" disabled={busy}>Save</button>
				<button type="button" onclick={() => (limitsOpen = false)}>Cancel</button>
			</form>
		{:else}
			<p class="hint">
				{#if s.limits.lumpPerYear !== null || s.limits.increasePct !== null}
					Your lender's limits: {s.limits.lumpPerYear !== null
						? `lump sums up to ${formatMoney(s.limits.lumpPerYear)} a year`
						: ''}{s.limits.lumpPerYear !== null && s.limits.increasePct !== null ? '; ' : ''}{s
						.limits.increasePct !== null
						? `payment up by ${s.limits.increasePct}%`
						: ''}.
				{:else}
					Lenders limit prepayments. Enter yours to be warned when a what-if goes over.
				{/if}
				<button type="button" class="link" onclick={() => (limitsOpen = true)}
					>{s.limits.lumpPerYear !== null || s.limits.increasePct !== null
						? 'Change'
						: 'Enter limits'}</button
				>
			</p>
		{/if}
	</div>
</div>

<style>
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 14px 16px;
	}
	input,
	button {
		font: inherit;
		color: var(--text);
	}
	input:not([type='checkbox']) {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		padding: 5px 8px;
		min-width: 0;
	}
	input[type='checkbox'] {
		accent-color: var(--accent);
		margin: 0;
	}
	.limits form button {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 5px 12px;
		cursor: pointer;
	}
	.limits form .primary {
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
		cursor: pointer;
	}
	.link:hover {
		background: var(--accent-soft);
	}
	.whatif {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 10px;
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	h2 {
		margin: 0;
		font-size: 1.05rem;
	}
	.hint {
		margin: 0;
		font-size: 0.85rem;
		color: var(--text-2);
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(190px, 100%), 1fr));
		gap: 10px 14px;
		align-items: end;
	}
	label {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 3px;
		font-size: 0.85rem;
	}
	label > span:first-child {
		color: var(--text-2);
	}
	label.check {
		display: flex;
		align-items: center;
		gap: 6px;
		padding-bottom: 6px;
	}
	label.check span {
		color: var(--text);
	}
	.money {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.money input {
		flex: 1 1 0;
		width: 100%;
		min-width: 0;
		text-align: right;
	}
	.notice {
		margin: 0;
		background: var(--warning-soft);
		border-left: 3px solid var(--warning);
		padding: 6px 10px;
		font-size: 0.9rem;
	}
	.compare {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.92rem;
	}
	.compare th,
	.compare td {
		padding: 6px 8px;
		text-align: left;
		border-top: 1px solid var(--line);
		vertical-align: top;
	}
	.compare thead th {
		border-top: none;
		color: var(--text-2);
		font-weight: 500;
		font-size: 0.82rem;
	}
	.compare tbody th {
		font-weight: 500;
		color: var(--text-2);
		white-space: nowrap;
	}
	.compare .num {
		text-align: left;
	}
	.em {
		font-weight: 600;
	}
	.delta {
		display: block;
		font-weight: 500;
		font-size: 0.8rem;
		color: var(--positive);
	}
	.delta.worse {
		color: var(--negative);
	}
	.delta.muted {
		color: var(--text-2);
	}
	.legend {
		display: flex;
		gap: 14px;
		font-size: 0.82rem;
		color: var(--text-2);
	}
	.legend span,
	.tip .row {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.key {
		display: inline-block;
		width: 12px;
		height: 3px;
		border-radius: 2px;
	}
	.key.base {
		background: var(--text-2);
	}
	.key.what {
		background: var(--series-1);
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
	.year {
		font-size: 11px;
		fill: var(--text-2);
		font-family: var(--font);
		text-anchor: end;
	}
	.tick.start {
		text-anchor: start;
	}
	.year {
		text-anchor: middle;
	}
	.renewal {
		stroke: var(--text-2);
		stroke-dasharray: 4 4;
	}
	.line {
		fill: none;
		stroke-width: 2;
		stroke-linejoin: round;
	}
	.line.base {
		stroke: var(--text-2);
		stroke-dasharray: 6 4;
	}
	.line.what {
		stroke: var(--series-1);
	}
	.cursor {
		stroke: var(--text-2);
		stroke-dasharray: 3 3;
	}
	.dot {
		stroke: var(--surface);
		stroke-width: 2;
	}
	.dot.base {
		fill: var(--text-2);
	}
	.dot.what {
		fill: var(--series-1);
	}
	.tip {
		position: absolute;
		top: 0;
		width: 200px;
		display: grid;
		gap: 2px;
		padding: 6px 10px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
		font-size: 0.85rem;
		pointer-events: none;
	}
	.tip .row .num {
		margin-left: auto;
	}
	.limits form {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: 10px 14px;
	}
	.limits form strong {
		flex-basis: 100%;
		font-size: 0.9rem;
	}
	.limits .money input {
		width: 8em;
	}
	@media (max-width: 600px) {
		.compare {
			font-size: 0.82rem;
		}
		.compare th,
		.compare td {
			padding: 6px 3px;
		}
		.compare tbody th {
			white-space: normal;
		}
	}
</style>
