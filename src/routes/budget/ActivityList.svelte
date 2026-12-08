<script lang="ts">
	import { shortDate } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import type { ActivityItem } from '#lib/server/budget/activity.ts';

	let { items, today }: { items: ActivityItem[]; today: string } = $props();
	const total = $derived(items.reduce((s, i) => s + i.amount, 0));
</script>

{#if items.length}
	<ul class="activity">
		{#each items as i (`${i.transactionId}-${i.via ?? ''}`)}
			<li>
				<span class="date">{shortDate(i.date, today)}</span>
				<span class="who">
					<span class="payee">{i.payee || '(no payee)'}</span>
					<span class="sub">
						<a href="/accounts/{i.accountId}">{i.accountName}</a>
						{#if i.via === 'payment'}· payment{:else if i.via}· {i.via}{/if}
						{#if !i.approved}· <a href="/">in Inbox</a>{/if}
					</span>
				</span>
				<span class="num" class:neg={i.amount < 0}>{formatMoney(i.amount)}</span>
			</li>
		{/each}
		<li class="total">
			<span></span>
			<span>{items.length} {items.length === 1 ? 'transaction' : 'transactions'}</span>
			<span class="num" class:neg={total < 0}>{formatMoney(total)}</span>
		</li>
	</ul>
{:else}
	<p class="none">No transactions in this category this month.</p>
{/if}

<style>
	.activity {
		list-style: none;
		margin: 0;
		padding: 0;
		font-size: 0.88rem;
	}
	li {
		display: grid;
		grid-template-columns: 4.5em minmax(0, 1fr) auto;
		gap: 10px;
		align-items: baseline;
		padding: 4px 0;
		border-bottom: 1px solid var(--line);
	}
	li:last-child {
		border-bottom: none;
	}
	.date {
		color: var(--text-2);
	}
	.who {
		min-width: 0;
	}
	.payee {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sub {
		display: block;
		font-size: 0.78rem;
		color: var(--text-2);
	}
	.sub a {
		color: inherit;
	}
	.total {
		font-weight: 600;
	}
	.none {
		margin: 0;
		color: var(--text-2);
		font-size: 0.88rem;
	}
</style>
