<script lang="ts">
	import ImportButton from '#lib/components/ImportButton.svelte';
	import MoreMenu from '#lib/components/MoreMenu.svelte';
	import IconEditor from './IconEditor.svelte';
	import SplitSection from './SplitSection.svelte';
	import PotSection from './PotSection.svelte';
	import LoanSection from './LoanSection.svelte';
	import ScheduledSection from './ScheduledSection.svelte';
	import AddTransaction from './AddTransaction.svelte';
	import ReconcileBar from './ReconcileBar.svelte';
	import ImportResults from '#lib/components/ImportResults.svelte';
	import AccountIcon from '#lib/components/AccountIcon.svelte';
	import TransactionRow, { listHead } from '#lib/components/TransactionRow.svelte';
	import TagBar from '#lib/components/TagBar.svelte';
	import { keepPage, type FormState } from '#lib/forms.ts';
	import { enhance } from '$app/forms';
	import { afterNavigate } from '$app/navigation';
	import { balanceAlarm, formatMoney } from '#lib/money.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const a = $derived(data.account);
	/** A card's balance leaves out what's pending, as the bank's does. */
	const posted = $derived(a.balance - a.pending);
	// Opened from search: bring the transaction into view (after SvelteKit sets the scroll).
	afterNavigate(() => {
		if (data.show) document.getElementById(`t${data.show}`)?.scrollIntoView({ block: 'center' });
	});

	const ui: FormState = $state({ busy: false, problem: null });
	const keep = keepPage(ui);
	const added = $derived(form?.imported?.reduce((n, f) => n + f.added, 0) ?? 0);

	const openAccounts = $derived(data.accounts.filter((x) => !x.closed));

	/** The add-a-transaction row and the reconcile question, open or not. */
	let adding = $state(false);
	let reconciling = $state(false);
	let scheduled: ScheduledSection | undefined = $state();

	/**
	 * Once the header has scrolled out of view, a slim bar with the name and balance stays
	 * at the top instead (and the column names pin under it).
	 */
	let headEl: HTMLElement | undefined = $state();
	let headGone = $state(false);
	$effect(() => {
		if (!headEl) return;
		const pinTop = parseFloat(getComputedStyle(headEl).getPropertyValue('--pin-top')) || 0;
		const watch = new IntersectionObserver(
			([e]) => (headGone = !e.isIntersecting && e.boundingClientRect.top < pinTop + 1),
			{ rootMargin: `-${pinTop}px 0px 0px 0px` }
		);
		watch.observe(headEl);
		return () => watch.disconnect();
	});

	/** Ticking transactions to tag many at once. */
	let selecting = $state(false);
	let selected: number[] = $state([]);
	const toggle = (id: number, on: boolean) =>
		(selected = on ? [...selected, id] : selected.filter((x) => x !== id));
	const tagsOnSelected = $derived.by(() => {
		const seen = new Map<number, { id: number; name: string }>();
		for (const r of data.rows)
			if (selected.includes(r.id)) for (const t of r.tags) seen.set(t.id, t);
		return [...seen.values()].sort((x, y) => x.name.localeCompare(y.name));
	});
	function stopSelecting() {
		selecting = false;
		selected = [];
	}
	// Another account or page shows other rows: nothing stays ticked that can't be seen.
	const where = $derived(`${a.id}:${data.pageNo}`);
	$effect(() => {
		void where;
		selected = [];
	});

	/** The "close this account?" question, open or not. */
	let closing = $state(false);

	const roleNote = $derived(
		a.role === 'split'
			? `Shared with ${a.partnerName}: every transaction is ${100 - (a.partnerSharePct ?? 50)}% yours, ${a.partnerSharePct}% theirs.`
			: a.role === 'pot'
				? `Shared pot with ${a.partnerName}. Every bill paid from it is planned at your ${100 - (a.partnerSharePct ?? 50)}% share.`
				: null
	);
</script>

<svelte:head><title>{a.name} · Tanuki</title></svelte:head>

<div class="pin-spot">
	<div class="pinned" class:show={headGone} aria-hidden={!headGone}>
		<AccountIcon icon={a.icon} kind={a.kind} size="1.4em" />
		<strong class="pin-name">{a.name}</strong>
		<span class="pin-balance">
			<span class="muted">Balance</span>
			<strong class="num" class:neg={balanceAlarm(posted, a.kind)}>{formatMoney(posted)}</strong>
		</span>
	</div>
</div>

<header class="head" bind:this={headEl}>
	<div class="title">
		<IconEditor icon={a.icon} kind={a.kind} name={a.name} submit={keep} />
		<div>
			<h1>{a.name}</h1>
			{#if roleNote}<p class="role">{roleNote}</p>{/if}
		</div>
	</div>
	<div class="side">
		{#if !a.closed}
			<button
				type="button"
				class="add-btn"
				aria-label="Add transaction"
				onclick={() => (adding = true)}
				disabled={adding}
				><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>Add<span
					class="wide">&nbsp;transaction</span
				></button
			>
			<ImportButton submit={keep} into={a.name} />
			<MoreMenu
				items={[{ label: 'Close account…', danger: true, onclick: () => (closing = true) }]}
			/>
		{/if}
		<div class="balance">
			<span class="muted">Balance</span>
			<strong class="num" class:neg={balanceAlarm(posted, a.kind)}>{formatMoney(posted)}</strong>
			{#if a.pending}
				<span class="pending muted">Pending <span class="num">{formatMoney(a.pending)}</span></span>
				<span class="pending muted"
					>Total with pending <span class="num">{formatMoney(a.balance)}</span></span
				>
			{/if}
			{#if !a.closed && a.kind !== 'loan'}
				<span class="cleared muted">
					<!-- On a card the balance above already is what has cleared. -->
					{#if a.kind !== 'credit'}Cleared <span class="num">{formatMoney(data.cleared)}</span>{/if}
					<button type="button" class="link" onclick={() => (reconciling = true)}>Reconcile</button>
				</span>
			{/if}
		</div>
	</div>
</header>

{#if a.closed}
	<form method="POST" action="?/reopenAccount" use:enhance={keep} class="closed-note">
		<span
			>This account is closed. Its history is kept; it's listed under Closed in the sidebar.</span
		>
		<button disabled={ui.busy}>Reopen</button>
	</form>
{:else if closing}
	<form
		method="POST"
		action="?/closeAccount"
		use:enhance={(input) => {
			const after = keep(input);
			return async (opts) => {
				if (typeof after === 'function') await after(opts);
				closing = false;
			};
		}}
		class="closed-note ask"
	>
		<span>
			Close {a.name}? Its history is kept, and it moves to Closed in the sidebar.
			{#if a.balance !== 0 && !a.onBudget}
				Its balance of {formatMoney(a.balance)} will be zeroed with an adjustment.
			{:else if a.balance !== 0}
				Its balance has to be $0.00 first: move what's left to another account.
			{/if}
		</span>
		<button class="primary" disabled={ui.busy || (a.balance !== 0 && a.onBudget)}>Close it</button>
		<button type="button" onclick={() => (closing = false)}>Cancel</button>
	</form>
{/if}

{#if ui.problem}<p class="error" role="alert">{ui.problem}</p>{/if}
{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}
{#if reconciling && !a.closed}
	<ReconcileBar
		cleared={data.cleared}
		card={a.kind === 'credit'}
		onBudget={a.onBudget}
		submit={keep}
		busy={ui.busy}
		onclose={() => (reconciling = false)}
	/>
{/if}
{#if data.split}
	<SplitSection
		balance={a.balance}
		pending={a.pending}
		summary={data.split.summary}
		statements={data.split.statements}
		open={data.split.open}
		suggested={data.split.suggested}
		today={data.today}
		submit={keep}
		busy={ui.busy}
	/>
{/if}
{#if data.pot}
	<PotSection
		accountName={a.name}
		balance={a.balance}
		summary={data.pot}
		today={data.today}
		submit={keep}
		busy={ui.busy}
	/>
{/if}

{#if data.loan && (data.loan.summary || !a.closed)}
	<LoanSection
		summary={data.loan.summary}
		balance={a.balance}
		today={data.today}
		submit={keep}
		busy={ui.busy}
	/>
{/if}

{#if form?.imported}
	<ImportResults files={form.imported}>
		{#if added}<a href="/">Review {added} new in the Inbox</a>{/if}
	</ImportResults>
{/if}

{#if !a.closed}
	<ScheduledSection
		bind:this={scheduled}
		schedules={data.schedules}
		categories={data.categories}
		onBudget={a.onBudget}
		shared={!!a.role}
		accountId={a.id}
		accounts={data.accounts}
		today={data.today}
		submit={keep}
		busy={ui.busy}
	/>
{/if}

{#if adding && !a.closed}
	<AddTransaction
		categories={data.categories}
		payees={data.payees}
		onBudget={a.onBudget}
		today={data.today}
		submit={keep}
		busy={ui.busy}
		onclose={() => (adding = false)}
	/>
{/if}

{#if data.rows.length}
	<div class="select-bar">
		{#if selecting}
			<span class="muted">Tick the transactions to tag.</span>
			<button
				type="button"
				class="link small"
				onclick={() => (selected = data.rows.map((r) => r.id))}>Tick all on this page</button
			>
			<button type="button" class="link small" onclick={stopSelecting}>Done</button>
		{:else}
			<button type="button" class="link small" onclick={() => (selecting = true)}
				>Tag several…</button
			>
		{/if}
	</div>
	{#if selected.length}
		<TagBar
			{selected}
			allTags={data.allTags}
			onThem={tagsOnSelected}
			onclear={() => (selected = [])}
		/>
	{/if}
	<div class="list">
		{@render listHead(true)}
		{#each data.rows as r (r.id)}
			<TransactionRow
				{r}
				categories={data.categories}
				allTags={data.allTags}
				accounts={openAccounts}
				today={data.today}
				submit={keep}
				busy={ui.busy}
				balance={r.runningBalance}
				onrepeat={a.closed ? undefined : (t) => scheduled?.startFrom(t)}
				found={r.id === data.show}
				selectable={selecting}
				selected={selected.includes(r.id)}
				onselect={toggle}
			/>
		{/each}
	</div>
{:else}
	<p class="muted">No transactions yet.</p>
{/if}

{#if data.pages > 1}
	<nav class="pager" aria-label="Pages">
		{#if data.pageNo > 1}<a href="?page={data.pageNo - 1}">Newer</a>{/if}
		<span class="muted">Page {data.pageNo} of {data.pages} · {data.total} transactions</span>
		{#if data.pageNo < data.pages}<a href="?page={data.pageNo + 1}">Older</a>{/if}
	</nav>
{/if}

<style>
	.closed-note {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		background: var(--surface-2);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 10px 14px;
		margin-bottom: 14px;
	}
	.closed-note.ask {
		border-color: var(--warning);
		background: var(--warning-soft);
	}
	.closed-note span {
		flex: 1 1 320px;
	}
	.closed-note button {
		font: inherit;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 12px;
		cursor: pointer;
	}
	.closed-note .primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--surface);
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 16px;
		margin-bottom: 20px;
		flex-wrap: wrap;
	}
	/* The slim bar: first on the page and pinned from the start, but takes no room and
	   only shows once the header has scrolled away. */
	.pin-spot {
		position: sticky;
		top: var(--pin-top, 0px);
		z-index: 6;
		height: 0;
		margin: 0 calc(-1 * var(--page-pad-x, 0px));
	}
	.pinned {
		height: var(--pinned-height);
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 var(--page-pad-x, 0px);
		background: var(--bg);
		border-bottom: 1px solid var(--line);
		visibility: hidden;
		opacity: 0;
		transform: translateY(-6px);
		transition:
			opacity 0.15s ease-out,
			transform 0.15s ease-out,
			visibility 0.15s;
	}
	.pinned.show {
		visibility: visible;
		opacity: 1;
		transform: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.pinned {
			transition: none;
		}
	}
	.pin-name {
		flex: 1;
		min-width: 0;
		font-size: 1.05rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pin-balance {
		display: flex;
		align-items: baseline;
		gap: 8px;
		white-space: nowrap;
	}
	.pin-balance .muted {
		font-size: 0.85rem;
	}
	.pin-balance strong {
		font-size: 1.1rem;
	}
	.title {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.role {
		margin: 4px 0 0;
		font-size: 0.9rem;
		color: var(--shared);
	}
	.side {
		display: flex;
		align-items: flex-end;
		gap: 20px;
	}
	.error {
		color: var(--negative);
	}
	.balance {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
	}
	.balance strong {
		font-size: 1.5rem;
	}
	.pending {
		font-size: 0.85rem;
	}
	.cleared {
		font-size: 0.85rem;
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.link {
		font: inherit;
		border: none;
		background: none;
		padding: 2px 6px;
		border-radius: 6px;
		color: var(--accent);
		font-weight: 500;
		cursor: pointer;
	}
	.link:hover {
		background: var(--accent-soft);
	}
	.add-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font: inherit;
		color: var(--surface);
		background: var(--accent);
		border: 1px solid var(--accent);
		border-radius: 8px;
		padding: 7px 14px;
		cursor: pointer;
	}
	.add-btn:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.add-btn svg {
		width: 16px;
		height: 16px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.2;
	}
	.list {
		/* The column names pin under the slim bar. */
		--pin-extra: var(--pinned-height);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
	}
	.pager {
		display: flex;
		gap: 16px;
		justify-content: center;
		align-items: center;
		padding: 16px;
	}
	/* By the room the page has beside the sidebar, like the rows below (TransactionRow). */
	@container page (max-width: 719px) {
		/* More of the name fits: the amount speaks for itself. */
		.pin-balance .muted {
			display: none;
		}
		.side {
			flex-wrap: wrap;
			align-items: center;
			gap: 10px 14px;
			width: 100%;
		}
		.balance {
			flex: 1 1 100%;
			align-items: flex-start;
			order: -1;
		}
		.wide {
			display: none;
		}
	}
	.select-bar {
		display: flex;
		gap: 14px;
		align-items: baseline;
		justify-content: flex-end;
		font-size: 0.85rem;
		margin: 4px 0 6px;
	}
</style>
