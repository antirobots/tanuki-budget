<script lang="ts">
	/** The transactions behind what was clicked on a chart. */
	import { shortDate } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import type { Outflow } from '#lib/server/insights.ts';

	interface Props {
		title: string;
		rows: Outflow[];
		today: string;
		/** Income: amounts shown as they are; spending: as money out. */
		income?: boolean;
		closeHref: string;
	}
	let { title, rows, today, income = false, closeHref }: Props = $props();
	const total = $derived(rows.reduce((s, r) => s + r.amount, 0));
</script>

<section class="txns" aria-label={title}>
	<header>
		<strong>{title}</strong>
		<span class="muted">{rows.length} transaction{rows.length === 1 ? '' : 's'}</span>
		<span class="num total">{formatMoney(income ? total : -total)}</span>
		<a href={closeHref} class="close" data-sveltekit-reset="false" aria-label="Close">×</a>
	</header>
	{#each rows as r (r.transactionId)}
		<div class="row">
			<span class="date muted">{shortDate(r.date, today)}</span>
			<span class="who">
				<span class="payee">{r.payee || 'No payee'}</span>
				<span class="sub muted">{r.category} · {r.accountName}</span>
			</span>
			<span class="num" class:neg={!income && r.amount > 0}
				>{formatMoney(income ? r.amount : -r.amount)}</span
			>
		</div>
	{:else}
		<p class="muted empty">Nothing here.</p>
	{/each}
</section>

<style>
	.txns {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		margin-top: 16px;
		overflow: hidden;
	}
	header {
		display: flex;
		align-items: baseline;
		gap: 10px;
		padding: 10px 14px;
		background: var(--surface-2);
	}
	.total {
		margin-left: auto;
		font-weight: 600;
	}
	.close {
		color: var(--text-2);
		text-decoration: none;
		font-size: 1.3rem;
		line-height: 1;
		padding: 0 4px;
	}
	.row {
		display: grid;
		grid-template-columns: 64px minmax(0, 1fr) auto;
		gap: 12px;
		align-items: center;
		padding: 8px 14px;
		border-top: 1px solid var(--line);
	}
	.who {
		display: grid;
		min-width: 0;
	}
	.payee,
	.sub {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sub {
		font-size: 0.8rem;
	}
	.neg {
		color: var(--negative);
	}
	.empty {
		padding: 10px 14px;
		margin: 0;
	}
</style>
