<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { plainAmount, shortDate } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import type { LoanSummary } from '#lib/server/loan.ts';
	import WhatIf from './WhatIf.svelte';

	interface Props {
		summary: LoanSummary | null;
		balance: number;
		today: string;
		submit: SubmitFunction;
		busy: boolean;
	}
	let { summary: s, balance, today, submit, busy }: Props = $props();

	let editing = $state(false);
	let correcting = $state(false);
	let showAll = $state(false);

	const HOW_OFTEN = { weekly: 'every week', biweekly: 'every 2 weeks', monthly: 'every month' };
	const longDate = (d: string) => shortDate(d, '0000-00-00');
	const shown = $derived(s ? (showAll ? s.payments : s.payments.slice(0, 6)) : []);

	/** Close a form once what it saved went through. */
	const closing =
		(close: () => void): SubmitFunction =>
		(input) => {
			const after = submit(input);
			return async (opts) => {
				if (typeof after === 'function') await after(opts);
				if (opts.result.type === 'success') close();
			};
		};
</script>

<section class="loan">
	{#if s && !editing}
		<div class="cards">
			<div class="card">
				<span class="label">Still owed</span>
				<strong class="num big">{formatMoney(s.owed)}</strong>
				<div class="line">
					<span
						>{(s.rateBp / 100).toFixed(2)}% {s.compounding === 'semi_annual'
							? 'fixed'
							: 'variable'}</span
					>
					<span>{formatMoney(s.payment)} {HOW_OFTEN[s.frequency]}</span>
				</div>
				{#if s.maturityDate}
					<div class="line">
						<span>Term ends</span><span>{longDate(s.maturityDate)} (rate renewed then)</span>
					</div>
				{/if}
			</div>
			<div class="card">
				<span class="label">Next payment · {shortDate(s.nextDue, today)}</span>
				{#if s.upcoming[0]}
					<strong class="num big">{formatMoney(s.upcoming[0].payment)}</strong>
					<div class="line">
						<span>Interest</span><span class="num">{formatMoney(s.upcoming[0].interest)}</span>
					</div>
					<div class="line">
						<span>Principal</span><span class="num">{formatMoney(s.upcoming[0].principal)}</span>
					</div>
				{/if}
			</div>
			<div class="card">
				<span class="label">Interest paid in {today.slice(0, 4)}</span>
				<strong class="num big">{formatMoney(s.interestThisYear)}</strong>
				<div class="line">
					<span>Paid off at this rate</span>
					<span>{s.paidOffOn ? longDate(s.paidOffOn) : 'not at this payment'}</span>
				</div>
			</div>
		</div>

		<div class="card">
			<div class="head">
				<h2>Payments</h2>
				<button type="button" class="link" onclick={() => (correcting = !correcting)}
					>Enter the lender's balance</button
				>
				<button type="button" class="link" onclick={() => (editing = true)}>Change details</button>
			</div>
			{#if correcting}
				<form
					method="POST"
					action="?/lenderBalance"
					use:enhance={closing(() => (correcting = false))}
					class="inline add"
				>
					<label>Balance <input class="amount" name="balance" inputmode="decimal" required /></label
					>
					<label>on <input type="date" name="date" value={today} required /></label>
					<button class="primary" disabled={busy}>Save</button>
					<button type="button" onclick={() => (correcting = false)}>Cancel</button>
					<span class="hint"
						>Any difference from Tanuki's figure is recorded as a correction, and later payments are
						worked out again.</span
					>
				</form>
			{/if}
			<div class="table-wrap">
				<table>
					<thead>
						<tr>
							<th>Date</th>
							<th class="num">Payment</th>
							<th class="num">Interest</th>
							<th class="num">Principal</th>
							<th class="num">Still owed after</th>
						</tr>
					</thead>
					<tbody>
						{#each [...s.upcoming].reverse() as p (p.dueDate)}
							<tr class="ahead">
								<td>{shortDate(p.dueDate, today)} <span class="tag">coming</span></td>
								<td class="num">{formatMoney(p.payment)}</td>
								<td class="num">{formatMoney(p.interest)}</td>
								<td class="num">{formatMoney(p.principal)}</td>
								<td class="num">{formatMoney(p.balanceAfter)}</td>
							</tr>
						{/each}
						{#each shown as p (p.dueDate)}
							<tr>
								<td>{shortDate(p.dueDate, today)}</td>
								<td class="num">{formatMoney(p.payment)}</td>
								<td class="num">{formatMoney(p.interest)}</td>
								<td class="num">{formatMoney(p.principal)}</td>
								<td class="num">{formatMoney(p.balanceAfter)}</td>
							</tr>
						{:else}
							<tr
								><td colspan="5" class="muted"
									>No payments due yet since the balance you entered.</td
								></tr
							>
						{/each}
					</tbody>
				</table>
			</div>
			{#if s.payments.length > 6}
				<button type="button" class="link more" onclick={() => (showAll = !showAll)}
					>{showAll ? 'Show fewer' : `Show all ${s.payments.length} payments`}</button
				>
			{/if}
			{#if s.lenderBalances.length}
				<p class="hint">
					Lender's balances:
					{#each s.lenderBalances as b, i (b.date)}{i ? '; ' : ''}{formatMoney(b.owed)} on {shortDate(
							b.date,
							today
						)}{b.correction ? ` (corrected by ${formatMoney(b.correction)})` : ''}{/each}
				</p>
			{/if}
		</div>
		<WhatIf summary={s} {today} {submit} {busy} />
	{:else}
		<form
			method="POST"
			action="?/loanSetup"
			use:enhance={closing(() => (editing = false))}
			class="card setup"
		>
			<h2>{s ? 'Change the payment details' : 'Set up payments'}</h2>
			{#if !s}
				<p class="hint">
					Tanuki splits each payment into interest and principal and lowers the balance as payments
					fall due. The details are on your lender's website.
				</p>
			{/if}
			<label
				><span>Interest rate</span>
				<input
					name="rate"
					inputmode="decimal"
					value={s ? (s.rateBp / 100).toFixed(2) : ''}
					placeholder="3.99"
					required
				/>%
			</label>
			<label
				><span>Type</span>
				<select name="compounding">
					<option value="semi_annual" selected={s?.compounding !== 'monthly'}
						>Fixed (interest compounded twice a year)</option
					>
					<option value="monthly" selected={s?.compounding === 'monthly'}
						>Variable (compounded monthly)</option
					>
				</select>
			</label>
			<label
				><span>Payment</span>
				<input
					class="amount"
					name="payment"
					inputmode="decimal"
					value={s ? plainAmount(s.payment) : ''}
					required
				/>
				<select name="frequency">
					<option value="biweekly" selected={!s || s.frequency === 'biweekly'}>every 2 weeks</option
					>
					<option value="weekly" selected={s?.frequency === 'weekly'}>every week</option>
					<option value="monthly" selected={s?.frequency === 'monthly'}>every month</option>
				</select>
			</label>
			<label
				><span>Next payment</span>
				<input type="date" name="nextDue" value={s?.nextDue ?? ''} required />
			</label>
			<label
				><span>Balance owed</span>
				<input
					class="amount"
					name="balance"
					inputmode="decimal"
					value={s ? plainAmount(s.owed) : plainAmount(Math.abs(balance))}
					required
				/>
				on <input type="date" name="balanceDate" value={today} required />
			</label>
			<label
				><span>Term ends</span>
				<input type="date" name="maturity" value={s?.maturityDate ?? ''} />
				<span class="muted">(optional)</span>
			</label>
			<p class="hint">
				The balance is your lender's figure for that date. Earlier balance adjustments dated after
				it are replaced by Tanuki's worked-out payments.
			</p>
			<div class="inline">
				<button class="primary" disabled={busy}>Save</button>
				{#if s}<button type="button" onclick={() => (editing = false)}>Cancel</button>{/if}
			</div>
		</form>
	{/if}
</section>

<style>
	.loan {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
		margin-bottom: 20px;
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
		gap: 12px;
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
		font-size: 1.5rem;
		margin: 2px 0 6px;
		text-align: left;
	}
	.line {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		font-size: 0.9rem;
		color: var(--text-2);
	}
	.head {
		display: flex;
		align-items: baseline;
		gap: 12px;
		margin-bottom: 8px;
	}
	.head h2,
	.setup h2 {
		font-size: 1.05rem;
	}
	.table-wrap {
		overflow-x: auto;
		max-width: 100%;
	}
	.loan,
	.loan > .card {
		min-width: 0;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9rem;
	}
	th {
		text-align: left;
		/* Sentence case, like the rest of the app. */
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-2);
		padding: 6px 8px;
		border-bottom: 1px solid var(--line);
	}
	th.num {
		text-align: right;
	}
	td {
		padding: 6px 8px;
		border-bottom: 1px solid var(--line);
	}
	tr.ahead td {
		color: var(--text-2);
		background: var(--surface-2);
	}
	.tag {
		font-size: 0.75rem;
		border: 1px solid var(--line);
		border-radius: 999px;
		padding: 0 6px;
		margin-left: 4px;
	}
	.setup {
		display: grid;
		gap: 10px;
		max-width: 640px;
	}
	.setup label {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.setup label > span:first-child {
		width: 110px;
		color: var(--text-2);
		font-size: 0.9rem;
	}
	.inline {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.add {
		margin-bottom: 10px;
	}
	input,
	select,
	button {
		font: inherit;
		color: var(--text);
	}
	input,
	select {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		padding: 5px 8px;
	}
	.amount {
		width: 120px;
		text-align: right;
	}
	button {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 12px;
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
	.more {
		margin-top: 8px;
	}
	.hint {
		font-size: 0.82rem;
		color: var(--text-2);
		margin: 4px 0 0;
	}
</style>
