<script lang="ts">
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { shortDate } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import { nextDate as stepDate } from '#lib/schedules.ts';
	import { keepPage, type FormState } from '#lib/forms.ts';
	import MoreMenu from '#lib/components/MoreMenu.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const ui: FormState = $state({ busy: false, problem: null });
	const keep = keepPage(ui);
	const date = (d: string) => shortDate(d, data.today);

	type Sub = (typeof data.subs)[number];
	// Only subscriptions. What looks like a bill (rent, insurance) waits with the hidden ones,
	// where "Show again" makes it a subscription.
	const visible = $derived(data.subs.filter((s) => !s.hidden && s.group === 'subscription'));
	const active = $derived(visible.filter((s) => s.status === 'active'));
	const stopped = $derived(
		visible
			.filter((s) => s.status !== 'active')
			.sort((a, b) => b.latestDate.localeCompare(a.latestDate))
	);
	const hidden = $derived(
		data.subs.filter((s) => (s.hidden || s.group !== 'subscription') && s.status === 'active')
	);
	const yearly = (list: Sub[]) => list.reduce((t, s) => t + s.perYear, 0);
	const byKey = $derived(new Map(data.subs.map((s) => [s.key, s])));

	// The next 30 days: every charge expected, your share. One that's late counts as today.
	const DAYS = 30;
	const addDays = (d: string, n: number) =>
		new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
	const days = $derived(Array.from({ length: DAYS }, (_, i) => addDays(data.today, i)));
	const upcoming = $derived.by(() => {
		const last = days[DAYS - 1];
		const out: { s: Sub; date: string; late: boolean }[] = [];
		for (const s of active) {
			const day = s.unit === 'week' ? null : Number(s.nextDate.slice(8));
			let d = s.nextDate;
			if (d < data.today) {
				out.push({ s, date: data.today, late: true });
				d = stepDate(d, s.every, s.unit, day);
			}
			for (; d <= last; d = stepDate(d, s.every, s.unit, day))
				if (d >= data.today) out.push({ s, date: d, late: false });
		}
		return out.sort((a, b) => a.date.localeCompare(b.date) || b.s.yours - a.s.yours);
	});
	const upcomingTotal = $derived(upcoming.reduce((t, u) => t + u.s.yours, 0));
	const perDay = $derived(
		days.map((d) => {
			const here = upcoming.filter((u) => u.date === d);
			return { date: d, here, total: here.reduce((t, u) => t + u.s.yours, 0) };
		})
	);
	const tallest = $derived(Math.max(1, ...perDay.map((p) => p.total)));
	/** Square root, so a $68 yearly renewal doesn't flatten a $4 app to nothing. */
	const barHeight = (cents: number) => (cents ? Math.max(4, Math.sqrt(cents / tallest) * 64) : 0);
	let showAll = $state(false);
	const AGENDA = 6;
	const weekday = (d: string) =>
		new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'short', timeZone: 'UTC' });

	// The ⋯ menus send one shared form.
	let menuForm: HTMLFormElement | undefined = $state();
	let pick = $state({ action: '', key: '', last: '' });
	async function send(action: string, s: Sub, extra: Partial<typeof pick> = {}) {
		pick = { action, key: s.key, last: '', ...extra };
		await tick();
		menuForm?.requestSubmit();
	}
	/** Cancelled moves it to Stopped straight away; it comes back if it charges again. */
	const menu = (s: Sub) => [
		s.status === 'cancelled'
			? { label: "I didn't cancel it", onclick: () => send('notCancelled', s) }
			: { label: 'I cancelled it', onclick: () => send('cancelled', s, { last: s.latestDate }) },
		s.manual
			? { label: 'Unmark', onclick: () => send('unmark', s) }
			: { label: 'Not a subscription', onclick: () => send('hide', s) }
	];

	const TAGS: Record<string, string> = {
		rose: 'Price up',
		new: 'New',
		stopped: 'Stopped',
		yearly: 'Due soon'
	};
</script>

<svelte:head><title>Subscriptions · Tanuki</title></svelte:head>

<h1>Subscriptions</h1>

<form method="POST" action="?/{pick.action}" use:enhance={keep} bind:this={menuForm} hidden>
	<input name="key" value={pick.key} />
	<input name="last" value={pick.last} />
</form>

{#if ui.problem}<p class="error" role="alert">{ui.problem}</p>{/if}
{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}

{#if !visible.length}
	<p class="empty">
		Nothing repeats yet. Tanuki looks for charges to the same payee, at about the same amount, every
		week, 2 weeks, month, 3 months or year.
	</p>
{:else}
	<p class="total">
		Your share comes to <strong class="num">{formatMoney(yearly(active))}</strong> a year, at today's
		prices.
	</p>

	<section class="ahead" aria-labelledby="ahead">
		<div class="ahead-head">
			<h2 id="ahead">Next 30 days</h2>
			<span class="num ahead-total">{formatMoney(upcomingTotal)}</span>
		</div>

		<div class="strip" role="img" aria-label="Charges expected each day for the next 30 days">
			{#each perDay as p, i (p.date)}
				<div
					class="day"
					class:week={i % 7 === 0}
					title={p.here.length
						? `${date(p.date)}: ${p.here.map((u) => `${u.s.payee} ${formatMoney(u.s.yours)}`).join(', ')}`
						: undefined}
				>
					{#if p.total}<span class="bar" style:height="{barHeight(p.total)}px"></span>{/if}
				</div>
			{/each}
		</div>
		<div class="strip-dates" aria-hidden="true">
			{#each perDay as p, i (p.date)}
				<span>{i === 0 ? 'Today' : i % 7 === 0 ? date(p.date) : ''}</span>
			{/each}
		</div>

		{#if upcoming.length}
			<ol class="agenda">
				{#each showAll ? upcoming : upcoming.slice(0, AGENDA) as u, i (`${u.s.key}:${u.date}:${i}`)}
					<li>
						<span class="when"
							>{#if u.late}<span class="late">Due</span>{:else}<span class="wd"
									>{weekday(u.date)}</span
								>
								{date(u.date)}{/if}</span
						>
						<span class="what">{u.s.payee}</span>
						<span class="num">{u.s.varies ? 'about ' : ''}{formatMoney(u.s.yours)}</span>
					</li>
				{/each}
			</ol>
			{#if upcoming.length > AGENDA}
				<button class="link" onclick={() => (showAll = !showAll)}
					>{showAll ? 'Show fewer' : `Show all ${upcoming.length}`}</button
				>
			{/if}
		{:else}
			<p class="muted">Nothing expected in the next 30 days.</p>
		{/if}
	</section>

	{#if data.notes.length}
		<section class="changes" aria-labelledby="changes">
			<h2 id="changes">What's changed</h2>
			<ul>
				{#each data.notes as n (n.id)}
					{@const s = byKey.get(n.key)!}
					{@const kind = n.id.split(':')[0]}
					<li>
						<span class="tag {kind}">{TAGS[kind]}</span>
						<span class="text">{n.text.replace(/^New: /, '')}</span>
						{#if kind === 'stopped'}
							<form method="POST" action="?/cancelled" use:enhance={keep}>
								<input type="hidden" name="key" value={s.key} />
								<input type="hidden" name="last" value={s.latestDate} />
								<button class="link" disabled={ui.busy}>Yes, I cancelled it</button>
							</form>
						{:else if kind === 'new' && s.scheduledId === null}
							<form method="POST" action="?/schedule" use:enhance={keep}>
								<input type="hidden" name="key" value={s.key} />
								<button class="link" disabled={ui.busy}>Schedule it</button>
							</form>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#snippet list(title: string, items: Sub[])}
		<section class="group" aria-label={title}>
			<div class="head">
				<h2>{title}</h2>
				<span class="col">Charged</span>
				<span class="col num">A year</span>
				<span class="col">Next</span>
			</div>
			<ul>
				{#each items as s (s.key)}
					<li>
						<div class="who">
							<a href="/search?q={encodeURIComponent(s.payee)}">{s.payee}</a>
							<span class="meta"
								>{s.accountName}{#if s.manual}<span class="by-you"> · added by you</span>{/if}</span
							>
						</div>
						<span class="charged">
							<span
								><span class="num">{s.varies ? 'about ' : ''}{formatMoney(s.latest)}</span>
								<span class="often">{s.intervalLabel.toLowerCase()}</span></span
							>
							{#if s.rose}<span class="was">was {formatMoney(s.rose.from)}</span>{/if}
							<span class="next-inline"
								>next {date(s.nextDate)}{#if s.nextDate < data.today}<span class="late">due</span
									>{/if}</span
							>
						</span>
						<span class="year">
							<span class="num">{formatMoney(s.perYear)}</span>
						</span>
						<span class="next"
							>{date(s.nextDate)}{#if s.nextDate < data.today}<span class="late">due</span
								>{/if}</span
						>
						<span class="state">
							{#if s.scheduledId !== null}
								<span class="scheduled" title="In Scheduled, so Look ahead counts it">
									<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg
									>Scheduled</span
								>
							{:else}
								<form method="POST" action="?/schedule" use:enhance={keep}>
									<input type="hidden" name="key" value={s.key} />
									<button class="link" disabled={ui.busy}>Schedule it</button>
								</form>
							{/if}
						</span>
						<MoreMenu items={menu(s)} label="More for {s.payee}" />
					</li>
				{/each}
			</ul>
		</section>
	{/snippet}

	{#if active.length}{@render list('Subscriptions', active)}{/if}

	{#if stopped.length}
		<details class="more-list">
			<summary>Stopped ({stopped.length})</summary>
			<ul>
				{#each stopped as s (s.key)}
					<li>
						<span class="who">{s.payee}</span>
						<span class="muted"
							>{formatMoney(s.latest)}
							{s.intervalLabel.toLowerCase()}, last {date(s.latestDate)}{s.status === 'cancelled'
								? ', you cancelled it'
								: ''}</span
						>
						<MoreMenu items={menu(s)} label="More for {s.payee}" />
					</li>
				{/each}
			</ul>
		</details>
	{/if}

	{#if hidden.length}
		<details class="more-list">
			<summary>Not subscriptions ({hidden.length})</summary>
			<p class="hint">
				Repeating charges that aren't subscriptions: bills, loans, or ones you hid.
			</p>
			<ul>
				{#each hidden as s (s.key)}
					<li>
						<span class="who">{s.payee}</span>
						<span class="muted">{formatMoney(s.latest)} {s.intervalLabel.toLowerCase()}</span>
						<form method="POST" action="?/show" use:enhance={keep}>
							<input type="hidden" name="key" value={s.key} />
							<button class="link" disabled={ui.busy}>Show again</button>
						</form>
					</li>
				{/each}
			</ul>
		</details>
	{/if}
{/if}

<style>
	.error {
		color: var(--negative);
	}
	.empty {
		color: var(--text-2);
		max-width: 60ch;
	}
	h2 {
		font-size: 1.05rem;
		margin: 0;
	}
	ul,
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	button.link {
		font: inherit;
		font-size: 0.88rem;
		font-weight: 500;
		color: var(--accent);
		background: none;
		border: none;
		padding: 2px 0;
		cursor: pointer;
		white-space: nowrap;
	}
	button.link:hover {
		text-decoration: underline;
	}
	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
	button:focus-visible,
	a:focus-visible,
	summary:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
		border-radius: 3px;
	}

	.ahead,
	.changes,
	.group,
	.more-list {
		max-width: 900px;
	}
	.total {
		margin: 0 0 22px;
		max-width: 62ch;
		font-size: 1.05rem;
		line-height: 1.5;
		color: var(--text-2);
	}
	.total strong {
		color: var(--text);
		font-weight: 700;
	}

	/* Next 30 days: the strip and the agenda under it. */
	.ahead {
		margin-bottom: 28px;
	}
	.ahead-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		margin-bottom: 10px;
	}
	.ahead-total {
		font-size: 1.35rem;
		font-weight: 700;
	}
	.strip {
		display: grid;
		grid-template-columns: repeat(30, 1fr);
		align-items: end;
		gap: 3px;
		height: 72px;
		padding-bottom: 4px;
		border-bottom: 1px solid var(--line);
	}
	.day {
		height: 100%;
		display: flex;
		flex-direction: column-reverse;
		justify-content: flex-start;
		gap: 2px;
		position: relative;
	}
	.day.week::before {
		content: '';
		position: absolute;
		left: -2px;
		top: 8px;
		bottom: -4px;
		border-left: 1px dashed color-mix(in srgb, var(--line) 80%, transparent);
	}
	.day:first-child::before {
		display: none;
	}
	.bar {
		display: block;
		background: var(--accent);
		width: 100%;
		border-radius: 3px;
	}
	.strip-dates {
		display: grid;
		grid-template-columns: repeat(30, 1fr);
		gap: 3px;
		margin: 5px 0 14px;
		font-size: 0.78rem;
		color: var(--text-2);
	}
	.strip-dates span {
		white-space: nowrap;
		overflow: visible;
	}
	.what {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.agenda li {
		display: grid;
		grid-template-columns: 7.5rem minmax(0, 1fr) auto;
		gap: 12px;
		padding: 6px 0;
		border-bottom: 1px solid color-mix(in srgb, var(--line) 50%, transparent);
	}
	.when {
		color: var(--text-2);
		font-size: 0.9rem;
	}
	.wd {
		display: inline-block;
		width: 2.4em;
	}
	.what {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.agenda .num {
		text-align: right;
	}
	.ahead button.link {
		margin-top: 6px;
	}
	.late {
		color: var(--warning);
		font-weight: 600;
		margin-left: 0.3em;
	}
	.when .late {
		margin-left: 0;
	}

	/* What's changed. */
	.changes {
		margin-bottom: 30px;
	}
	.changes h2 {
		margin-bottom: 8px;
	}
	.changes li {
		display: flex;
		align-items: baseline;
		gap: 12px;
		padding: 7px 0;
		border-bottom: 1px solid color-mix(in srgb, var(--line) 50%, transparent);
	}
	.changes .text {
		flex: 1;
		min-width: 0;
	}
	.tag {
		flex: none;
		width: 5.6rem;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-2);
	}
	.tag.rose {
		color: var(--negative);
	}
	.tag.new {
		color: var(--accent);
	}
	.tag.yearly {
		color: var(--warning);
	}

	/* The lists. */
	.group {
		margin-bottom: 30px;
	}
	.head,
	.group li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 12.5rem 6.5rem 6.5rem 7rem 28px;
		align-items: center;
		gap: 0 14px;
	}
	.head {
		padding-bottom: 6px;
		border-bottom: 1px solid var(--line);
	}
	.head h2 {
		grid-column: 1;
	}
	.col {
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-2);
	}
	.head .num {
		text-align: right;
	}
	.group li {
		padding: 10px 0;
		border-bottom: 1px solid color-mix(in srgb, var(--line) 50%, transparent);
	}
	.who {
		display: grid;
		min-width: 0;
	}
	.who a {
		color: var(--text);
		text-decoration: none;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.who a:hover {
		text-decoration: underline;
	}
	.by-you {
		color: var(--text-2);
	}
	.meta {
		font-size: 0.82rem;
		color: var(--text-2);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.charged {
		display: grid;
	}
	.often {
		color: var(--text-2);
		font-size: 0.88rem;
	}
	.was {
		font-size: 0.78rem;
		color: var(--negative);
	}
	.year {
		display: grid;
		gap: 4px;
		text-align: right;
	}
	.year .num {
		font-weight: 600;
	}
	.next {
		color: var(--text-2);
		font-size: 0.9rem;
		white-space: nowrap;
	}
	.state {
		justify-self: end;
	}
	.next-inline {
		display: none;
	}
	.scheduled {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 0.85rem;
		color: var(--positive);
	}
	.scheduled svg {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	/* Stopped and hidden: out of the way. */
	.more-list {
		margin-bottom: 14px;
	}
	.more-list summary {
		cursor: pointer;
		color: var(--text-2);
		font-weight: 600;
		padding: 4px 0;
	}
	.more-list li {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 7px 0;
		border-bottom: 1px solid color-mix(in srgb, var(--line) 50%, transparent);
	}
	.more-list .who {
		display: block;
		flex: 1;
	}
	.hint {
		margin: 2px 0 6px;
		font-size: 0.85rem;
		color: var(--text-2);
	}
	.more-list .muted {
		font-size: 0.88rem;
	}

	@container page (max-width: 719px) {
		.strip {
			gap: 2px;
		}
		.strip-dates {
			gap: 2px;
		}
		.agenda li {
			grid-template-columns: 5.2rem minmax(0, 1fr) auto;
		}
		.wd {
			display: none;
		}
		.changes li {
			flex-wrap: wrap;
			gap: 2px 10px;
		}
		.tag {
			width: auto;
			flex-basis: 100%;
		}
		.head .col {
			display: none;
		}
		.head {
			display: block;
		}
		.group li {
			grid-template-columns: minmax(0, 1fr) auto 28px;
			grid-template-areas:
				'who year menu'
				'charged state state';
			gap: 4px 10px;
		}
		.who {
			grid-area: who;
		}
		.year {
			grid-area: year;
		}
		.group li > :global(.more) {
			grid-area: menu;
		}
		.charged {
			grid-area: charged;
			font-size: 0.88rem;
		}
		.next {
			display: none;
		}
		.next-inline {
			display: block;
			color: var(--text-2);
			font-size: 0.82rem;
		}
		.state {
			align-self: end;
		}
		.state {
			grid-area: state;
		}
		.more-list li {
			flex-wrap: wrap;
		}
	}
	@media (prefers-reduced-motion: no-preference) {
		.bar {
			transition: height 0.2s ease;
		}
	}
</style>
