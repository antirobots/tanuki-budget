<script lang="ts">
	import { formatMoney } from '#lib/money.ts';
	import { shortDate } from '#lib/format.ts';
	import TagBar from '#lib/components/TagBar.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const f = $derived(data.found);
	const asked = $derived(!!(data.q.trim() || data.from || data.to));

	/** Ticked results, to tag many at once. */
	let selected: number[] = $state([]);
	const toggle = (id: number, on: boolean) =>
		(selected = on ? [...selected, id] : selected.filter((x) => x !== id));
	const tagsOnSelected = $derived.by(() => {
		const seen = new Map<number, { id: number; name: string }>();
		for (const r of f.rows) if (selected.includes(r.id)) for (const t of r.tags) seen.set(t.id, t);
		return [...seen.values()].sort((x, y) => x.name.localeCompare(y.name));
	});
	const allTicked = $derived(f.rows.length > 0 && f.rows.every((r) => selected.includes(r.id)));
	const someTicked = $derived(selected.length > 0 && !allTicked);
	const tickAll = (on: boolean) => (selected = on ? f.rows.map((r) => r.id) : []);
	// A new search starts with nothing ticked.
	$effect(() => {
		void data.q;
		void data.from;
		void data.to;
		selected = [];
	});
</script>

<svelte:head><title>Search · Tanuki</title></svelte:head>

<h1>Search</h1>

<form method="GET" class="filters" data-sveltekit-keepfocus>
	<label class="words"
		><span>Payee, memo, category, tag or amount</span><input
			name="q"
			value={data.q}
			type="search"
			placeholder="e.g. costco, 42.10, >500, #trip"
			autocomplete="off"
		/></label
	>
	<label><span>From</span><input name="from" type="date" value={data.from} /></label>
	<label><span>To</span><input name="to" type="date" value={data.to} /></label>
	<button class="primary">Search</button>
</form>
<p class="hint muted">
	Every word must match. A number finds that amount (spent or received); <code>&gt;500</code> and
	<code>&lt;20</code> find amounts over or under. <code>#trip</code> finds a tag (write spaces as
	dashes: <code>#side-business</code>). Closed accounts are included.
</p>

{#if asked}
	<section class="card">
		<p class="sum">
			<span
				>{f.count}
				{f.count === 1 ? 'transaction' : 'transactions'}{f.count > f.rows.length
					? ` · showing the newest ${f.rows.length}`
					: ''}</span
			>
			{#if f.count}<span class="num" class:neg={f.total < 0}>Total {formatMoney(f.total)}</span
				>{/if}
		</p>
		{#if f.rows.length}
			<label class="all">
				<input
					type="checkbox"
					class="pick"
					checked={allTicked}
					indeterminate={someTicked}
					onchange={(e) => tickAll(e.currentTarget.checked)}
				/>
				<span
					>Select all {f.rows.length}{f.count > f.rows.length ? ' shown' : ''}
					{#if !selected.length}<span class="muted"> · or tick results to tag them</span>{/if}</span
				>
			</label>
			{#if selected.length}
				<TagBar
					{selected}
					allTags={data.allTags}
					onThem={tagsOnSelected}
					onclear={() => (selected = [])}
				/>
			{/if}
			<ul>
				{#each f.rows as r (r.id)}
					<li>
						<input
							type="checkbox"
							class="pick"
							checked={selected.includes(r.id)}
							aria-label="Tick {r.payee || 'this transaction'}"
							onchange={(e) => toggle(r.id, e.currentTarget.checked)}
						/>
						<a href="/accounts/{r.accountId}?show={r.id}">
							<span class="date muted">{shortDate(r.date, data.today)}</span>
							<span class="who">
								<span class="payee"
									>{r.kind === 'transfer' && r.transferAccount
										? `Transfer: ${r.transferAccount}`
										: r.payee}</span
								>
								{#if r.memo}<span class="memo muted">{r.memo}</span>{/if}
								{#each r.tags as t (t.id)}<span class="chip">#{t.name}</span>{/each}
							</span>
							<span class="cat">{r.lineCount > 1 ? 'Split' : (r.categoryName ?? '')}</span>
							<span class="acct muted">{r.accountName}</span>
							<span class="num amount" class:neg={r.amount < 0}>{formatMoney(r.amount)}</span>
						</a>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">Nothing found.</p>
		{/if}
	</section>
{/if}

<style>
	h1 {
		margin-bottom: 12px;
	}
	.filters {
		display: grid;
		grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) auto;
		gap: 10px 12px;
		align-items: end;
		max-width: 860px;
	}
	label {
		display: grid;
		gap: 3px;
		font-size: 0.85rem;
	}
	label > span {
		color: var(--text-2);
	}
	input,
	button {
		font: inherit;
		color: var(--text);
		min-width: 0;
	}
	input {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		padding: 5px 8px;
	}
	.primary {
		background: var(--accent);
		border: 1px solid var(--accent);
		color: var(--surface);
		border-radius: 6px;
		padding: 5px 14px;
		cursor: pointer;
	}
	.hint {
		font-size: 0.85rem;
		max-width: 860px;
		margin: 8px 0 16px;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 10px 12px;
		max-width: 1000px;
	}
	.sum {
		display: flex;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 6px;
		margin: 2px 4px 8px;
		font-weight: 600;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li {
		border-top: 1px solid var(--line);
	}
	li a {
		display: grid;
		grid-template-columns: 56px minmax(0, 1fr) minmax(0, 12em) minmax(0, 10em) 100px;
		gap: 12px;
		align-items: baseline;
		padding: 7px 4px;
		color: var(--text);
		text-decoration: none;
		border-radius: 6px;
	}
	li a:hover {
		background: var(--surface-2);
	}
	.date,
	.acct {
		font-size: 0.88rem;
	}
	.who {
		display: grid;
		min-width: 0;
	}
	.payee {
		font-weight: 500;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.memo {
		font-size: 0.82rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cat,
	.acct {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.amount {
		text-align: right;
	}
	.neg {
		color: var(--negative);
	}
	@media (max-width: 700px) {
		.filters {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		}
		.filters .words {
			grid-column: 1 / -1;
		}
		li a {
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 2px 10px;
		}
		.who {
			grid-column: 1;
			grid-row: 1;
		}
		.amount {
			grid-column: 2;
			grid-row: 1;
		}
		.date,
		.cat,
		.acct {
			grid-row: 2;
			font-size: 0.8rem;
		}
		.date {
			grid-column: 1;
		}
		.cat {
			display: none;
		}
		.acct {
			grid-column: 2;
			text-align: right;
		}
	}
	li:has(.pick) {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	li:has(.pick) > a {
		flex: 1;
		min-width: 0;
	}
	.pick {
		flex: none;
		margin-left: 8px;
	}
	.chip {
		font-size: 0.75rem;
		color: var(--accent);
		background: var(--surface-2);
		border-radius: 999px;
		padding: 0 8px;
		margin-left: 6px;
	}
	.all {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0 0 6px;
		font-size: 0.85rem;
		cursor: pointer;
		width: fit-content;
	}
	.all > span {
		color: var(--text);
	}
</style>
