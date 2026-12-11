<script lang="ts">
	import { enhance } from '$app/forms';
	import GuideCard from '#lib/components/GuideCard.svelte';
	import ImportButton from '#lib/components/ImportButton.svelte';
	import ImportResults from '#lib/components/ImportResults.svelte';
	import TransactionRow, { listHead } from '#lib/components/TransactionRow.svelte';
	import { keepPage, type FormState, act } from '#lib/forms.ts';
	import { BRIDGE_URL, quietText } from '#lib/quietBank.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const readyCount = $derived(data.rows.filter((r) => r.ready).length);
	const waiting = $derived(data.files.filter((f) => f.status === 'needs_account'));
	const results = $derived(data.files.filter((f) => f.status !== 'needs_account'));
	const openAccounts = $derived(data.accounts.filter((a) => !a.closed));

	const ui: FormState = $state({ busy: false, problem: null });
	const keep = keepPage(ui);
</script>

<svelte:head><title>Inbox · Tanuki</title></svelte:head>

<GuideCard guide={data.guide} />

<header class="head">
	<h1>Inbox <span class="muted count">· {data.rows.length} to review</span></h1>
	<div class="actions">
		{#if data.bank.connected}
			<form method="POST" action={act('fetchBank')} use:enhance={keep}>
				<button disabled={ui.busy} title="Fetch new transactions from your banks through SimpleFIN"
					>Fetch now</button
				>
			</form>
		{/if}
		<ImportButton submit={keep} />
		{#if readyCount}
			<form method="POST" action={act('approveReady')} use:enhance={keep}>
				<button class="primary" disabled={ui.busy}>Approve {readyCount} ready</button>
			</form>
		{/if}
	</div>
</header>

{#if ui.problem}<p class="error" role="alert">{ui.problem}</p>{/if}
{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}

{#if data.bank.problem}
	<p class="bank-note problem" role="alert">
		Fetching from your banks didn't work: {data.bank.problem}
		<a href="/settings/bank">Bank connection</a>
	</p>
{/if}
{#each data.bank.quiet as b (b.org)}
	<p class="bank-note" role="alert">
		{quietText(b, data.today)}
		<a href={BRIDGE_URL} target="_blank" rel="noreferrer">SimpleFIN Bridge</a>
	</p>
{/each}
{#each data.bank.messages as m (m)}
	<p class="bank-note">SimpleFIN says: {m} <a href="/settings/bank">Bank connection</a></p>
{/each}
{#if data.subscriptionNotes.length}
	<div class="bank-note subs">
		<ul>
			{#each data.subscriptionNotes as n (n.id)}<li>{n.text}</li>{/each}
		</ul>
		<a href="/insights/subscriptions">Subscriptions</a>
		<form method="POST" action={act('seenSubscriptions')} use:enhance={keep}>
			{#each data.subscriptionNotes as n (n.id)}<input
					type="hidden"
					name="note"
					value={n.id}
				/>{/each}
			<button class="link" disabled={ui.busy}>Got it</button>
		</form>
	</div>
{/if}
{#if data.reviewNote}
	<div class="bank-note subs">
		<span>{data.reviewNote.text}.</span>
		<a href="/insights/review?month={data.reviewNote.month}">Open the review</a>
		<form method="POST" action={act('seenReview')} use:enhance={keep}>
			<input type="hidden" name="month" value={data.reviewNote.month} />
			<button class="link" disabled={ui.busy}>Got it</button>
		</form>
	</div>
{/if}
{#if data.bank.toLink}
	<p class="bank-note">
		SimpleFIN found {data.bank.toLink === 1 ? 'an account' : `${data.bank.toLink} accounts`} to link.
		<a href="/settings/bank">Link {data.bank.toLink === 1 ? 'it' : 'them'}</a>
	</p>
{/if}

<p class="drop">
	Drop bank downloads anywhere on this page (OFX, QFX, QBO or CSV), or on an account's page to
	import straight into that account.
</p>

{#each waiting as f (f.id)}
	<form class="card ask" method="POST" action={act('assign')} use:enhance={keep}>
		<input type="hidden" name="file" value={f.id} />
		<span>
			Which account is <strong>{f.filename}</strong>?
			{#if f.accountRef}<span class="muted">Account {f.accountRef}; Tanuki will remember it.</span>
			{:else}<span class="muted"
					>This file doesn't say, so you'll be asked each time. Quicken/OFX downloads do say.</span
				>{/if}
		</span>
		<select name="account" required>
			<option value="">Choose account</option>
			{#each openAccounts as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
		</select>
		<button>Import</button>
	</form>
{/each}

{#if results.length}
	<ImportResults files={results} dated>
		<form method="POST" action={act('dismiss')} use:enhance={keep}>
			<button class="link">Dismiss</button>
		</form>
	</ImportResults>
{/if}

{#if data.rows.length}
	<div class="list">
		{@render listHead(false)}
		{#each data.rows as r (r.id)}
			<TransactionRow
				{r}
				categories={data.categories}
				allTags={data.allTags}
				accounts={openAccounts}
				today={data.today}
				submit={keep}
				busy={ui.busy}
				showAccount
			/>
		{/each}
	</div>
{:else}
	<div class="empty card">
		<h2>All caught up</h2>
		<p class="muted">Download recent transactions from your banks and drop the files here.</p>
		{#if !openAccounts.length}
			<p class="muted">
				You have no accounts yet. <a href="/accounts/new">Add an account</a> first.
			</p>
		{/if}
	</div>
{/if}

<style>
	.head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
		margin-bottom: 12px;
	}
	.count {
		font-weight: 400;
		font-size: 1rem;
	}
	.actions {
		display: flex;
		gap: 8px;
	}
	button,
	select,
	input {
		font: inherit;
		color: var(--text);
	}
	.bank-note {
		margin: 0 0 10px;
		padding: 8px 12px;
		border-radius: 6px;
		background: var(--warning-soft);
		font-size: 0.92rem;
	}
	.bank-note.problem {
		background: var(--negative-soft);
	}
	.bank-note a {
		color: var(--accent);
		margin-left: 4px;
	}
	.bank-note.subs {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 14px;
		background: var(--accent-soft);
	}
	.bank-note.subs ul {
		flex: 1 1 100%;
		margin: 0;
		padding-left: 1.1em;
	}
	.bank-note.subs a {
		margin-left: 0;
	}
	.bank-note.subs button.link {
		border: none;
		background: none;
		padding: 0;
		color: var(--accent);
		font: inherit;
		cursor: pointer;
		text-decoration: underline;
	}
	button {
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
	.error {
		color: var(--negative);
	}
	.drop {
		border: 1px dashed var(--line);
		border-radius: var(--radius);
		padding: 10px 14px;
		color: var(--text-2);
		margin: 0 0 12px;
		font-size: 0.9rem;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 12px 14px;
	}
	.ask {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
		margin-bottom: 12px;
	}
	.ask > span {
		flex: 1 1 300px;
	}
	.list {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
	}
	.empty {
		text-align: center;
		padding: 40px 16px;
	}
	.empty h2 {
		margin-bottom: 6px;
	}
</style>
