<script lang="ts">
	import { formatMoney } from '#lib/money.ts';
	import { monthLabel, shortDate } from '#lib/format.ts';
	import TxnList from '../TxnList.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const r = $derived(data.review);
	const name = $derived(data.month ? monthLabel(data.month) : '');
	const before = $derived(data.prev ? monthLabel(data.prev) : '');
	const today = $derived(data.today);

	// The review is on screen: its Inbox note can go. (Done here, not when the data loads,
	// since hovering a link already loads it.)
	$effect(() => {
		if (!data.month) return;
		const body = new FormData();
		body.set('month', data.month);
		void fetch('/insights/review?/seen', {
			method: 'POST',
			body,
			headers: { 'x-sveltekit-action': 'true' }
		});
	});

	/** "$X over" / "$X under" for spent against a budget. */
	const versus = (spent: number, budget: number) =>
		spent === budget
			? 'right on budget'
			: `${formatMoney(Math.abs(spent - budget))} ${spent > budget ? 'over' : 'under'}`;

	const href = (key: string) => `?month=${data.month}&show=${encodeURIComponent(key)}`;
	const names = $derived(
		new Map(r ? [...r.groups, ...r.top, ...r.over, ...r.changes].map((l) => [l.key, l.name]) : [])
	);
	const pickedTitle = $derived(
		data.show === 'u' ? 'Not categorised yet' : (names.get(data.show ?? '') ?? 'Transactions')
	);
	const biggestGroup = $derived(r?.groups[0]?.amount ?? 0);
</script>

<svelte:head><title>Review · Insights · Tanuki</title></svelte:head>

{#if !data.month || !r}
	<div class="card">
		<p>Your first review comes once a month of your budget is over.</p>
	</div>
{:else}
	<nav class="months" aria-label="Months">
		{#if data.prev}<a href="?month={data.prev}" aria-label="Previous month">‹</a>{:else}<span
				class="off">‹</span
			>{/if}
		<strong>{name} in review</strong>
		{#if data.next}<a href="?month={data.next}" aria-label="Next month">›</a>{:else}<span
				class="off">›</span
			>{/if}
	</nav>

	<div class="card">
		<h2>Did you stick to your budget?</h2>
		<p class="summary" class:warn={r.spent > r.assigned}>
			Spent {formatMoney(r.spent)} of {formatMoney(r.assigned)} assigned · {versus(
				r.spent,
				r.assigned
			)}
		</p>
		{#if r.everyday}
			<p>
				<a href="/insights/pace?month={data.month}">Everyday</a>:
				{#if r.everyday.budget === 0}
					{formatMoney(r.everyday.spent)} spent, nothing assigned
				{:else}
					spent {formatMoney(r.everyday.spent)} of {formatMoney(r.everyday.budget)} · {versus(
						r.everyday.spent,
						r.everyday.budget
					)}
				{/if}
			</p>
		{/if}
		{#if r.over.length}
			<p class="muted label">Spent more than was assigned:</p>
			<ul class="lines">
				{#each r.over as o (o.key)}
					<li>
						<a href={href(o.key)}>{o.name}</a>
						<span class="muted">
							spent {formatMoney(o.spent)} of {formatMoney(o.assigned)}{#if o.belowZero}
								· <span class="warn">went below zero</span>{/if}
						</span>
						<span class="num warn">{formatMoney(o.amount)} over</span>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">No category spent more than was assigned to it.</p>
		{/if}
	</div>

	<div class="card">
		<h2>Where it went</h2>
		{#if r.groups.length}
			<ul class="lines bars">
				{#each r.groups as g (g.key)}
					<li>
						<a href={href(g.key)}>{g.name}</a>
						<span class="bar" aria-hidden="true"
							><span
								style:width="{biggestGroup > 0 ? Math.max(0, (g.amount / biggestGroup) * 100) : 0}%"
							></span></span
						>
						<span class="num">{formatMoney(g.amount)}</span>
					</li>
				{/each}
			</ul>
		{/if}
		{#if r.uncategorised}
			<p>
				<a href={href('u')}>Not categorised yet</a>: {formatMoney(r.uncategorised)}
				<span class="muted">(not in the budget yet)</span>
			</p>
		{/if}

		<div class="cols">
			<section>
				<h3>Biggest categories</h3>
				<ul class="lines">
					{#each r.top as t (t.key)}
						<li>
							<a href={href(t.key)}>{t.name}</a><span class="num">{formatMoney(t.amount)}</span>
						</li>
					{:else}
						<li class="muted">No spending.</li>
					{/each}
				</ul>
			</section>
			<section>
				<h3>
					Biggest changes{#if data.prev}
						from {before}{/if}
				</h3>
				<ul class="lines">
					{#each r.changes as c (c.key)}
						<li>
							<a href={href(c.key)}>{c.name}</a>
							<span class="num">{c.amount > 0 ? '+' : '−'}{formatMoney(Math.abs(c.amount))}</span>
						</li>
					{:else}
						<li class="muted">No month before to compare with.</li>
					{/each}
				</ul>
			</section>
			<section>
				<h3>Largest purchases</h3>
				<ul class="lines">
					{#each r.largest as t (t.transactionId)}
						<li>
							<span
								>{t.payee || 'No payee'}
								<span class="muted">{shortDate(t.date, today)} · {t.category}</span></span
							>
							<span class="num">{formatMoney(t.amount)}</span>
						</li>
					{:else}
						<li class="muted">No purchases.</li>
					{/each}
				</ul>
			</section>
		</div>
	</div>

	{#if r.tags.length}
		<div class="card">
			<h2>Tags this month</h2>
			<ul class="lines">
				{#each r.tags as t (t.id)}
					<li>
						<a href="/insights/tags?show={t.id}">#{t.name}</a>
						<span class="muted"
							>{t.count} transaction{t.count === 1 ? '' : 's'}{#if t.in}
								· in {formatMoney(t.in)}{/if}{#if t.out}
								· out {formatMoney(t.out)}{/if}</span
						>
						<span class="num">{formatMoney(t.net)}</span>
					</li>
				{/each}
			</ul>
		</div>
	{/if}

	{#if data.picked}
		<TxnList title={pickedTitle} rows={data.picked} {today} closeHref="?month={data.month}" />
	{/if}

	<p class="muted note">
		Spending categories only, your part, refunds taken off. Totals match the budget page for
		{name}.
	</p>
{/if}

<style>
	.months {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-bottom: 12px;
	}
	.months a,
	.months .off {
		font-size: 1.3rem;
		line-height: 1;
		padding: 2px 8px;
		text-decoration: none;
	}
	.months .off {
		color: var(--text-2);
		opacity: 0.4;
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
	h3 {
		font-size: 0.9rem;
		margin: 12px 0 6px;
	}
	.summary {
		font-weight: 600;
		margin: 0 0 8px;
	}
	.warn {
		color: var(--warning);
	}
	.label {
		margin: 10px 0 4px;
	}
	.lines {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.lines li {
		display: flex;
		align-items: baseline;
		gap: 10px;
		padding: 4px 0;
		border-bottom: 1px solid var(--line);
	}
	.lines li:last-child {
		border-bottom: none;
	}
	.lines .num {
		margin-left: auto;
		white-space: nowrap;
	}
	.bars li {
		align-items: center;
	}
	.bars a {
		flex: 0 0 9rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.bar {
		flex: 1;
		height: 10px;
		background: var(--surface-2);
		border-radius: 5px;
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--series-1);
	}
	.cols {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 0 24px;
	}
	.note {
		font-size: 0.85rem;
	}
</style>
