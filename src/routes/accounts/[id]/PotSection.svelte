<script lang="ts">
	import { act } from '#lib/forms.ts';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { plainAmount, shortDate } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import type { PotSummary } from '#lib/server/pot.ts';

	interface Props {
		accountName: string;
		balance: number;
		summary: PotSummary;
		today: string;
		submit: SubmitFunction;
		busy: boolean;
	}
	let { accountName, balance, summary: s, today, submit, busy }: Props = $props();

	const name = $derived(s.partnerName);
	const billsTotal = $derived(s.bills.reduce((t, b) => t + b.amount, 0));
	const yoursTotal = $derived(s.bills.reduce((t, b) => t + b.yours, 0));
	const overPrompt = $derived(s.owed !== null && s.prompt !== null && s.owed > s.prompt);
	const monthName = $derived(
		new Date(`${s.month}-01T00:00:00Z`).toLocaleDateString('en-CA', {
			month: 'long',
			timeZone: 'UTC'
		})
	);

	let showing: 'topUp' | 'release' | 'takeBack' | 'prompt' | null = $state(null);
	const toggle = (what: typeof showing) => (showing = showing === what ? null : what);

	/** Close a form once what it saved went through. */
	const closing: SubmitFunction = (input) => {
		const after = submit(input);
		return async (opts) => {
			if (typeof after === 'function') await after(opts);
			if (opts.result.type === 'success') showing = null;
		};
	};
</script>

<section class="pot">
	<div class="cards">
		<div class="card">
			<span class="label">In the pot</span>
			<strong class="num big" class:neg={balance < 0}>{formatMoney(balance)}</strong>
			<div class="line">
				<span>{monthName} bills</span><span class="num">{formatMoney(billsTotal)}</span>
			</div>
			<div class="line">
				<span>Your {s.yourPct}% of them</span><span class="num">{formatMoney(yoursTotal)}</span>
			</div>
		</div>

		<div class="card shared">
			{#if s.owed === null}
				<span class="label">Owed to the pot</span>
				<p>This starts counting when your budget starts.</p>
			{:else if s.owed > 0}
				<span class="label">You owe the pot</span>
				<strong class="num big">{formatMoney(s.owed)}</strong>
				{#if overPrompt}
					<p class="nudge">
						That's past your {formatMoney(s.prompt!)} reminder. Maybe time to top up?
					</p>
				{:else}
					<p class="hint">Your share of the bills, less what you've sent in. It carries forward.</p>
				{/if}
				<div class="inline">
					<button type="button" class="primary" onclick={() => toggle('topUp')}>Top up</button>
					<button type="button" onclick={() => toggle('release')}>Release</button>
				</div>
			{:else if s.owed < 0}
				<span class="label">You're ahead</span>
				<strong class="num big">{formatMoney(-s.owed)}</strong>
				<p class="hint">You've sent in more than your share. It counts towards the next bills.</p>
				<div class="inline">
					<button type="button" onclick={() => toggle('takeBack')}>Take it back</button>
				</div>
			{:else}
				<span class="label">Owed to the pot</span>
				<strong class="num big">{formatMoney(0)}</strong>
				<p class="hint">You're even: what you've sent in covers your share of the bills.</p>
			{/if}
		</div>
	</div>

	{#if showing === 'topUp' && s.owed}
		<div class="card note">
			<p>
				Send <strong>{formatMoney(s.owed)}</strong> from one of your accounts to {accountName} at your
				bank. Tanuki can't move money; it counts once the transfer shows up in a download.
			</p>
		</div>
	{:else if showing === 'release' && s.owed}
		<form method="POST" action={act('release')} use:enhance={closing} class="card note">
			<p>
				If {name} covered it, the <strong>{formatMoney(s.owed)}</strong> goes back to Ready to Assign
				and you're even with the pot.
			</p>
			<div class="inline">
				<button class="primary" disabled={busy}>Release {formatMoney(s.owed)}</button>
				<button type="button" onclick={() => (showing = null)}>Cancel</button>
			</div>
		</form>
	{:else if showing === 'takeBack' && s.owed}
		<div class="card note">
			<p>
				Move <strong>{formatMoney(-s.owed)}</strong> from {accountName} to one of your own accounts at
				your bank. Tanuki can't move money; it counts once the transfer shows up in a download.
			</p>
		</div>
	{/if}

	<div class="card">
		<div class="head">
			<h2>{monthName} bills</h2>
			<span class="muted small">charged to your categories at {s.yourPct}%</span>
		</div>
		{#if s.bills.length}
			<div class="table-wrap">
				<table>
					<thead>
						<tr>
							<th>Date</th>
							<th>Payee</th>
							<th class="num">Bill</th>
							<th class="num">Yours</th>
						</tr>
					</thead>
					<tbody>
						{#each s.bills as b (b.id)}
							<tr>
								<td>{shortDate(b.date, today)}</td>
								<td>{b.payee}</td>
								<td class="num">{formatMoney(b.amount)}</td>
								<td class="num">{formatMoney(b.yours)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<p class="muted small">No bills paid from the pot yet this month.</p>
		{/if}
		<p class="small">
			Put in this month:
			{#each s.contributions as c, i (c.name)}{i ? ' · ' : ''}{c.isYou ? 'you' : c.name}
				{formatMoney(c.month)}{/each}.
			{#if s.since}
				Since {shortDate(s.since, today)}:
				{#each s.contributions as c, i (c.name)}{i ? ' · ' : ''}{c.isYou ? 'you' : c.name}
					{formatMoney(c.sinceStart)}{/each}.
			{/if}
		</p>
	</div>

	<div class="small">
		{#if showing === 'prompt'}
			<form method="POST" action={act('potPrompt')} use:enhance={closing} class="inline">
				<label
					>Remind me when I owe the pot more than
					<input
						class="amount"
						name="amount"
						inputmode="decimal"
						placeholder="never"
						value={s.prompt === null ? '' : plainAmount(s.prompt)}
					/>
				</label>
				<button class="primary" disabled={busy}>Save</button>
				<button type="button" onclick={() => (showing = null)}>Cancel</button>
			</form>
		{:else}
			{s.prompt === null
				? 'No reminder set for what you owe the pot.'
				: `Reminder when you owe the pot more than ${formatMoney(s.prompt)}.`}
			<button type="button" class="link" onclick={() => toggle('prompt')}>Change</button>
		{/if}
	</div>
</section>

<style>
	.pot {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
		margin-bottom: 20px;
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
		gap: 12px;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 14px 16px;
	}
	.card.shared {
		border-color: color-mix(in srgb, var(--shared) 40%, var(--line));
		background: color-mix(in srgb, var(--shared-soft) 60%, var(--surface));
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
	.shared .big {
		color: var(--shared);
	}
	.line {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		font-size: 0.9rem;
		color: var(--text-2);
	}
	p {
		margin: 6px 0;
		font-size: 0.9rem;
	}
	.hint,
	.small {
		font-size: 0.82rem;
		color: var(--text-2);
	}
	.nudge {
		color: var(--text);
		font-weight: 500;
	}
	.inline {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-top: 8px;
	}
	label {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		font-size: 0.9rem;
	}
	input,
	button {
		font: inherit;
		color: var(--text);
	}
	input {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		padding: 5px 8px;
	}
	.amount {
		width: 110px;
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
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 10px;
		margin-bottom: 8px;
	}
	.head h2 {
		font-size: 1.05rem;
		margin: 0;
	}
	.table-wrap {
		overflow-x: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9rem;
	}
	th {
		text-align: left;
		font-weight: 500;
		color: var(--text-2);
		font-size: 0.82rem;
		padding: 4px 6px;
		border-bottom: 1px solid var(--line);
	}
	td {
		padding: 6px;
		border-bottom: 1px solid var(--line);
	}
	.num {
		text-align: right;
	}
</style>
