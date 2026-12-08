<script lang="ts">
	import { enhance } from '$app/forms';
	import { ago, shortDate } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import { keepPage, type FormState } from '#lib/forms.ts';
	import { BRIDGE_URL, quietText } from '#lib/quietBank.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const ui: FormState = $state({ busy: false, problem: null });
	const keep = keepPage(ui);

	const budget = $derived(data.targets.filter((t) => t.onBudget));
	const tracking = $derived(data.targets.filter((t) => !t.onBudget));
	const nameOf = (id: number | null) => data.targets.find((t) => t.id === id)?.name ?? '';
	const quietIds = $derived(new Set(data.bank.quiet.flatMap((b) => b.accounts.map((a) => a.id))));
</script>

<svelte:head><title>Bank connection · Tanuki</title></svelte:head>

<p class="back"><a href="/settings">Settings</a></p>
<h1>Bank connection</h1>
<p class="intro">
	Fetch transactions straight from your banks through SimpleFIN Bridge, instead of downloading
	files. Tanuki can only read your accounts, never move money. Banks SimpleFIN doesn't cover keep
	using downloads.
</p>

{#if ui.problem}<p class="error" role="alert">{ui.problem}</p>{/if}
{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}

{#if !data.bank.connected}
	<section class="card">
		<h2>Connect</h2>
		<ol class="steps">
			<li>
				Sign up at <a href={BRIDGE_URL} target="_blank" rel="noreferrer">SimpleFIN Bridge</a> and connect
				your banks there.
			</li>
			<li>On SimpleFIN Bridge, make a setup token for a new app, and paste it here.</li>
		</ol>
		<form method="POST" action="?/connect" use:enhance={keep} class="token">
			<label for="token">Setup token</label>
			<textarea id="token" name="token" rows="3" autocomplete="off" spellcheck="false"></textarea>
			<div>
				<button class="primary" disabled={ui.busy}>{ui.busy ? 'Connecting…' : 'Connect'}</button>
			</div>
			<p class="hint">A setup token works once. Tanuki keeps the connection it gets, encrypted.</p>
		</form>
	</section>
{:else}
	<section class="card status">
		<div class="status-line">
			<p>
				Connected to SimpleFIN.
				{#if data.bank.fetchedAt}Last fetched {ago(data.bank.fetchedAt)}.{:else}Not fetched yet.{/if}
				<span class="muted">It fetches once a day by itself.</span>
			</p>
			<form method="POST" action="?/fetchBank" use:enhance={keep}>
				<button class="primary" disabled={ui.busy}>{ui.busy ? 'Fetching…' : 'Fetch now'}</button>
			</form>
		</div>
		{#if form?.fetched !== undefined}
			<p class="ok" role="status">
				Fetched: {form.fetched} new {form.fetched === 1
					? 'transaction'
					: 'transactions'}{form.fetched ? ', waiting in the Inbox' : ''}.
			</p>
		{/if}
		{#if data.bank.problem}<p class="error" role="alert">{data.bank.problem}</p>{/if}
		{#each data.bank.messages as m (m)}<p class="note">SimpleFIN says: {m}</p>{/each}
		{#if !data.bank.problem}
			{#each data.bank.quiet as b (b.org)}
				<p class="note">
					{quietText(b, data.today)}
					<a href={BRIDGE_URL} target="_blank" rel="noreferrer">SimpleFIN Bridge</a>
				</p>
			{/each}
		{/if}
		{#if form?.movedFrom}
			<p class="ok" role="status">
				Linked. {form.movedFrom} was bringing in that account before; it's now left out.
			</p>
		{/if}
	</section>

	<section class="card">
		<h2>Accounts</h2>
		<p class="hint top">
			Link each account SimpleFIN finds to one in Tanuki. A budget account brings its transactions
			to the Inbox; a tracking account (a loan, investments) brings its balance.
		</p>
		{#if !data.bank.accounts.length}
			<p class="muted">No accounts yet. Fetch now to see what SimpleFIN finds.</p>
		{/if}
		<ul class="accounts">
			{#each data.bank.accounts as a (a.id)}
				<li>
					<div class="who">
						<strong>{a.name}</strong>
						<span class="muted">{a.org}</span>
					</div>
					<span class="num">{a.balance === null ? '' : formatMoney(a.balance)}</span>
					<form method="POST" action="?/link" use:enhance={keep}>
						<input type="hidden" name="sf" value={a.id} />
						<select
							name="account"
							aria-label="Tanuki account for {a.name}"
							value={a.accountId !== null ? String(a.accountId) : a.leftOut ? 'out' : ''}
							onchange={(e) => e.currentTarget.form?.requestSubmit()}
							disabled={ui.busy}
						>
							{#if a.accountId === null && !a.leftOut}<option value="">Choose…</option>{/if}
							<option value="out">Leave out</option>
							<optgroup label="Budget accounts: bring transactions">
								{#each budget as t (t.id)}<option value={String(t.id)}>{t.name}</option>{/each}
							</optgroup>
							<optgroup label="Tracking accounts: bring the balance">
								{#each tracking as t (t.id)}<option value={String(t.id)}>{t.name}</option>{/each}
							</optgroup>
						</select>
					</form>
					<span class="brings" class:todo={a.accountId === null && !a.leftOut}>
						{#if a.brings === 'transactions'}Transactions into {nameOf(a.accountId)}
						{:else if a.brings === 'balance'}Balance into {nameOf(a.accountId)}
						{:else if a.leftOut}Left out
						{:else}Not linked yet{/if}
						{#if a.accountId !== null && quietIds.has(a.accountId) && a.balanceDate}
							<span class="stale">· nothing new since {shortDate(a.balanceDate, data.today)}</span>
						{/if}
					</span>
				</li>
			{/each}
		</ul>
	</section>

	<details class="card disconnect">
		<summary>Disconnect…</summary>
		<p class="hint">
			Tanuki forgets the connection and stops fetching. Everything already fetched stays, and the
			links above are kept for if you connect again. To stop SimpleFIN itself, remove the app on
			SimpleFIN Bridge too.
		</p>
		<form method="POST" action="?/disconnect" use:enhance={keep}>
			<button class="danger" disabled={ui.busy}>Disconnect</button>
		</form>
	</details>
{/if}

<style>
	.stale {
		color: var(--warning);
	}
	button {
		font: inherit;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 12px;
		cursor: pointer;
	}
	button:hover {
		background: var(--surface-2);
	}
	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--surface);
	}
	.primary:hover {
		background: var(--accent);
		filter: brightness(1.1);
	}
	.back {
		margin: 0 0 6px;
		font-size: 0.9rem;
	}
	.back a {
		color: var(--accent);
	}
	h1 {
		margin-bottom: 8px;
	}
	.intro {
		max-width: 68ch;
		color: var(--text-2);
		margin: 0 0 20px;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 16px 18px;
		max-width: 760px;
		margin-bottom: 16px;
	}
	h2 {
		font-size: 1.05rem;
		margin-bottom: 10px;
	}
	.steps {
		margin: 0 0 14px;
		padding-left: 1.3em;
		display: grid;
		gap: 4px;
	}
	.steps a {
		color: var(--accent);
	}
	.token {
		display: grid;
		gap: 8px;
	}
	.token label {
		font-weight: 600;
		font-size: 0.9rem;
	}
	textarea {
		font: 0.85rem/1.4 var(--mono);
		color: var(--text);
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 8px;
		resize: vertical;
		word-break: break-all;
	}
	.status-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px 16px;
	}
	.status-line p {
		margin: 0;
	}
	.ok {
		color: var(--positive);
		margin: 10px 0 0;
	}
	.error {
		color: var(--negative);
	}
	.status .error {
		margin: 10px 0 0;
	}
	.note {
		margin: 10px 0 0;
		padding: 8px 10px;
		border-radius: 6px;
		background: var(--warning-soft);
	}
	.hint {
		font-size: 0.85rem;
		color: var(--text-2);
		margin: 8px 0 0;
	}
	.hint.top {
		margin: 0 0 12px;
		max-width: 68ch;
	}
	.accounts {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.accounts li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 220px);
		grid-template-areas: 'who amount pick' 'who brings brings';
		align-items: center;
		gap: 2px 14px;
		padding: 10px 0;
		border-top: 1px solid var(--line);
	}
	.accounts li:first-child {
		border-top: none;
	}
	.who {
		grid-area: who;
		display: grid;
		min-width: 0;
	}
	.who .muted {
		font-size: 0.85rem;
	}
	.accounts .num {
		grid-area: amount;
	}
	.accounts form {
		grid-area: pick;
	}
	.accounts select {
		width: 100%;
		font: inherit;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 5px 8px;
	}
	.brings {
		grid-area: brings;
		justify-self: end;
		font-size: 0.82rem;
		color: var(--text-2);
	}
	.brings.todo {
		color: var(--warning);
		font-weight: 600;
	}
	.disconnect summary {
		cursor: pointer;
		color: var(--text-2);
	}
	.disconnect form {
		margin-top: 10px;
	}
	.danger {
		color: var(--negative);
	}
	@container page (max-width: 719px) {
		.accounts li {
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas: 'who amount' 'pick pick' 'brings brings';
			gap: 6px 12px;
		}
		.brings {
			justify-self: start;
		}
	}
</style>
