<script lang="ts">
	// The fonts offered in Settings, bundled with the app; a browser only loads the one in use.
	import '@fontsource-variable/figtree';
	import '@fontsource-variable/geist';
	import '@fontsource-variable/inter';
	import '@fontsource-variable/ibm-plex-sans';
	import '@fontsource-variable/noto-sans';
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import AccountIcon from '#lib/components/AccountIcon.svelte';
	import SearchBox from '#lib/components/SearchBox.svelte';
	import { balanceAlarm, formatMoney } from '#lib/money.ts';
	import { shortDate } from '#lib/format.ts';
	import { page } from '$app/state';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { tick, untrack } from 'svelte';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const sections = $derived([
		{
			title: 'Cash',
			items: data.accounts.filter((a) => a.onBudget && !a.closed && a.kind !== 'credit')
		},
		{
			title: 'Credit cards',
			items: data.accounts.filter((a) => a.onBudget && !a.closed && a.kind === 'credit')
		},
		{ title: 'Tracking', items: data.accounts.filter((a) => !a.onBudget && !a.closed) }
	]);
	/** What the mark beside an account's icon says when you point at it. */
	function bankNote(a: (typeof data.accounts)[number]): string {
		if (a.quietSince)
			return `No news from the bank since ${shortDate(a.quietSince, data.today)}: it may need reconnecting on SimpleFIN Bridge`;
		const b = a.bank!;
		const owes = a.kind === 'credit' || a.kind === 'loan';
		const money = (c: number) => formatMoney(owes ? -c : c);
		const when = shortDate(b.asOf, data.today);
		if (b.ok) return `Matches the bank: ${money(b.bank)} on ${when}`;
		return `Doesn't match the bank: it said ${money(b.bank)} on ${when}, Tanuki has ${money(b.tanuki)}`;
	}

	const closed = $derived(data.accounts.filter((a) => a.closed));
	const total = (items: typeof data.accounts) =>
		items.reduce((s, a) => s + a.balance - a.pending, 0);
	let menuOpen = $state(false);

	/** Pages kept under "More", so the sidebar stays short. */
	const MORE = [
		['/review', 'Review'],
		['/ahead', 'Look ahead'],
		['/subscriptions', 'Subscriptions'],
		['/tags', 'Tags']
	] as const;
	/** Open or closed is remembered on this device; it opens by itself on one of its pages. */
	let moreOpen = $state(false);
	$effect(() => {
		const path = page.url.pathname;
		untrack(() => {
			moreOpen =
				MORE.some(([href]) => href === path) || localStorage.getItem('tanuki.more') === '1';
		});
	});
	function toggleMore() {
		moreOpen = !moreOpen;
		localStorage.setItem('tanuki.more', moreOpen ? '1' : '0');
	}

	// Drag an account to move it within its section of the sidebar.
	let dragging: { id: number; section: string } | null = $state(null);
	let dropAt: { id: number; after: boolean } | null = $state(null);
	let orderForm: HTMLFormElement | undefined = $state();
	let orderIds = $state('');
	function dragStart(e: DragEvent, id: number, section: string) {
		dragging = { id, section };
		e.dataTransfer?.setData('text/plain', String(id));
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
	}
	function dragOver(e: DragEvent, id: number, section: string) {
		if (!dragging || dragging.section !== section || dragging.id === id) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
		dropAt = { id, after: e.clientY > box.top + box.height / 2 };
	}
	async function drop(e: DragEvent, items: { id: number }[]) {
		e.preventDefault();
		const from = dragging;
		const to = dropAt;
		dragging = dropAt = null;
		if (!from || !to) return;
		const before = items.map((a) => a.id);
		const ids = before.filter((id) => id !== from.id);
		ids.splice(ids.indexOf(to.id) + (to.after ? 1 : 0), 0, from.id);
		if (ids.join() === before.join()) return;
		orderIds = ids.join(',');
		await tick();
		orderForm?.requestSubmit();
	}

	// Undo and redo: buttons, and Ctrl+Z / Ctrl+Shift+Z (Cmd on a Mac) outside text boxes.
	let undoing = $state(false);
	let undoProblem: string | null = $state(null);
	let undoForm: HTMLFormElement | undefined = $state();
	let redoForm: HTMLFormElement | undefined = $state();
	const afterUndo: SubmitFunction = ({ action }) => {
		undoing = true;
		undoProblem = null;
		const redoing = action.search.includes('redo');
		return async ({ result }) => {
			if (result.type === 'failure') undoProblem = String(result.data?.message ?? '');
			else if (result.type === 'error')
				undoProblem = "That didn't go through: Tanuki couldn't be reached.";
			else if (result.type === 'success' && result.data?.done)
				say(`${redoing ? 'Redone' : 'Undone'}: ${result.data.done}`, redoing ? 'undo' : 'redo');
			await invalidateAll().catch(() => {});
			undoing = false;
		};
	};

	// After each change, a short message at the bottom with a button to take it back.
	let toast: { text: string; offer: 'undo' | 'redo' } | null = $state(null);
	let toastTimer: ReturnType<typeof setTimeout> | undefined;
	let lastStep = untrack(() => data.undo.lastId);
	function say(text: string, offer: 'undo' | 'redo') {
		toast = { text, offer };
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toast = null), 7000);
	}
	$effect(() => {
		const id = data.undo.lastId;
		const label = data.undo.undo;
		untrack(() => {
			if (id !== null && (lastStep === null || id > lastStep) && label) say(label, 'undo');
			lastStep = id;
		});
	});
	function takeBack() {
		const form = toast?.offer === 'redo' ? redoForm : undoForm;
		toast = null;
		form?.requestSubmit();
	}
	function shortcut(e: KeyboardEvent) {
		if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.altKey) return;
		if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
		const form = e.shiftKey ? redoForm : undoForm;
		if (!form || undoing || (e.shiftKey ? !data.undo.redo : !data.undo.undo)) return;
		e.preventDefault();
		form.requestSubmit();
	}
</script>

<svelte:window onkeydown={shortcut} />

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Tanuki</title>
</svelte:head>

{#if !data.signedIn}
	<main class="bare">
		{@render children()}
	</main>
{:else}
	<div class="shell">
		<header class="topbar">
			<a href="/" class="brand"><img src={favicon} alt="" width="24" height="24" />Tanuki</a>
			<button class="menu" aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}>
				Accounts
			</button>
		</header>

		<nav class="sidebar" class:open={menuOpen} aria-label="Accounts">
			<div class="brand-row">
				<a href="/" class="brand desktop"
					><img src={favicon} alt="" width="26" height="26" />Tanuki</a
				>
				<div class="undo">
					<form method="POST" action="/undo?/undo" use:enhance={afterUndo} bind:this={undoForm}>
						<button
							disabled={!data.undo.undo || undoing}
							title={data.undo.undo ? `Undo: ${data.undo.undo} (Ctrl+Z)` : 'Nothing to undo'}
							aria-label={data.undo.undo ? `Undo: ${data.undo.undo}` : 'Nothing to undo'}
						>
							<svg viewBox="0 0 24 24" aria-hidden="true"
								><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg
							>
						</button>
					</form>
					<form method="POST" action="/undo?/redo" use:enhance={afterUndo} bind:this={redoForm}>
						<button
							disabled={!data.undo.redo || undoing}
							title={data.undo.redo ? `Redo: ${data.undo.redo} (Ctrl+Shift+Z)` : 'Nothing to redo'}
							aria-label={data.undo.redo ? `Redo: ${data.undo.redo}` : 'Nothing to redo'}
						>
							<svg viewBox="0 0 24 24" aria-hidden="true"
								><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg
							>
						</button>
					</form>
				</div>
			</div>
			{#if data.undo.undo}
				<p class="undo-what" title={data.undo.undo}>Last: {data.undo.undo}</p>
			{/if}
			{#if undoProblem}<p class="undo-what problem">{undoProblem}</p>{/if}
			<SearchBox today={data.today} onpick={() => (menuOpen = false)} />
			<a
				href="/"
				class="account inbox"
				aria-current={page.url.pathname === '/' ? 'page' : undefined}
				onclick={() => (menuOpen = false)}
			>
				<span class="name">Inbox</span>
				{#if data.inboxCount}<span class="badge">{data.inboxCount}</span>{/if}
			</a>
			<a
				href="/budget"
				class="account"
				aria-current={page.url.pathname === '/budget' ? 'page' : undefined}
				onclick={() => (menuOpen = false)}
			>
				<span class="name">Budget</span>
			</a>
			<a
				href="/insights"
				class="account"
				aria-current={page.url.pathname.startsWith('/insights') ? 'page' : undefined}
				onclick={() => (menuOpen = false)}
			>
				<span class="name">Insights</span>
			</a>
			<div class="budget">
				<button
					type="button"
					class="account more-toggle"
					aria-expanded={moreOpen}
					onclick={toggleMore}
				>
					<span class="name">More</span>
					<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
				</button>
				{#if moreOpen}
					{#each MORE as [href, label] (href)}
						<a
							{href}
							class="account sub-page"
							aria-current={page.url.pathname === href ? 'page' : undefined}
							onclick={() => (menuOpen = false)}
						>
							<span class="name">{label}</span>
						</a>
					{/each}
				{/if}
			</div>
			{#each sections as section (section.title)}
				{#if section.items.length}
					<div class="section">
						<div class="section-head">
							<span>{section.title}</span>
							<span class="num">{formatMoney(total(section.items))}</span>
						</div>
						{#each section.items as a (a.id)}
							<a
								href="/accounts/{a.id}"
								class="account"
								class:dragging={dragging?.id === a.id}
								class:drop-before={dropAt?.id === a.id && !dropAt.after}
								class:drop-after={dropAt?.id === a.id && dropAt.after}
								aria-current={page.params.id === String(a.id) ? 'page' : undefined}
								onclick={() => (menuOpen = false)}
								draggable="true"
								title="Drag to move it"
								ondragstart={(e) => dragStart(e, a.id, section.title)}
								ondragover={(e) => dragOver(e, a.id, section.title)}
								ondrop={(e) => drop(e, section.items)}
								ondragend={() => (dragging = dropAt = null)}
							>
								<span class="icon-spot">
									<AccountIcon icon={a.icon} kind={a.kind} size="1.45em" />
									{#if a.bank || a.quietSince}
										{@const good = !a.quietSince && !!a.bank?.ok}
										<span class="bank-mark" class:off={!good} title={bankNote(a)}
											><span aria-hidden="true">{good ? '✓' : '!'}</span><span class="sr"
												>{bankNote(a)}</span
											></span
										>
									{/if}
								</span>
								<span class="name" title={a.name}>{a.name}</span>
								<span class="num" class:neg={balanceAlarm(a.balance - a.pending, a.kind)}
									>{formatMoney(a.balance - a.pending)}</span
								>
							</a>
							{#each data.partners.filter((p) => p.accountId === a.id) as p (p.partnerName)}
								<a href="/accounts/{a.id}" class="partner" onclick={() => (menuOpen = false)}>
									<span
										>{p.owed >= 0 ? `${p.partnerName} owes you` : `You owe ${p.partnerName}`}</span
									>
									<span class="num">{formatMoney(Math.abs(p.owed))}</span>
								</a>
							{/each}
							{#each data.pots.filter((p) => p.accountId === a.id) as p (p.accountId)}
								<a
									href="/accounts/{a.id}"
									class="partner"
									class:nudge={p.overPrompt}
									onclick={() => (menuOpen = false)}
								>
									<span>{p.owed > 0 ? 'You owe the pot' : "You're ahead"}</span>
									<span class="num">{formatMoney(Math.abs(p.owed))}</span>
								</a>
							{/each}
						{/each}
					</div>
				{/if}
			{/each}
			<div class="section add-account">
				{#if !data.accounts.length}<p class="muted none">No accounts yet.</p>{/if}
				<a
					href="/accounts/new"
					class="add-link"
					aria-current={page.url.pathname === '/accounts/new' ? 'page' : undefined}
					onclick={() => (menuOpen = false)}>+ Add account</a
				>
			</div>
			{#if closed.length}
				<details class="section">
					<summary class="section-head">Closed ({closed.length})</summary>
					{#each closed as a (a.id)}
						<a
							href="/accounts/{a.id}"
							class="account muted"
							aria-current={page.params.id === String(a.id) ? 'page' : undefined}
							onclick={() => (menuOpen = false)}
						>
							<span class="name" title={a.name}>{a.name}</span>
						</a>
					{/each}
				</details>
			{/if}
			<div class="foot">
				<a
					href="/settings/account"
					class="me"
					aria-current={page.url.pathname === '/settings/account' ? 'page' : undefined}
					title="Your login, password and devices"
					onclick={() => (menuOpen = false)}
				>
					<span class="initial" aria-hidden="true"
						>{data.userName?.trim().charAt(0).toUpperCase()}</span
					>
					<span class="name">{data.userName}</span>
				</a>
				<a
					href="/settings"
					class="gear"
					aria-current={page.url.pathname === '/settings' ? 'page' : undefined}
					onclick={() => (menuOpen = false)}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true"
						><circle cx="12" cy="12" r="3" /><path
							d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
						/></svg
					>
					<span>Settings</span>
				</a>
				<a
					href="/help"
					class="gear help-link"
					title="Help"
					aria-label="Help"
					aria-current={page.url.pathname === '/help' ? 'page' : undefined}
					onclick={() => (menuOpen = false)}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true"
						><circle cx="12" cy="12" r="9" /><path
							d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.6-2.4 2.2-2.4 3.7"
						/><path d="M12 17.3v.01" /></svg
					>
				</a>
			</div>
		</nav>

		<form method="POST" action="/accounts?/order" use:enhance bind:this={orderForm} hidden>
			<input name="ids" value={orderIds} />
		</form>

		<main>
			{@render children()}
		</main>
	</div>
{/if}

<div class="toast-spot" aria-live="polite">
	{#if toast}
		<div class="toast">
			<span class="toast-text">{toast.text}</span>
			<button onclick={takeBack} disabled={undoing}
				>{toast.offer === 'redo' ? 'Redo' : 'Undo'}</button
			>
			<button class="toast-close" aria-label="Close" onclick={() => (toast = null)}>×</button>
		</div>
	{/if}
</div>

<style>
	.bare {
		min-height: 100vh;
		display: grid;
		place-items: center;
		padding: 24px 16px;
	}
	.icon-spot {
		position: relative;
		display: inline-flex;
		flex: none;
	}
	.bank-mark {
		position: absolute;
		right: -4px;
		bottom: -3px;
		width: 12px;
		height: 12px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		font-size: 8px;
		font-weight: 800;
		line-height: 1;
		background: var(--positive);
		color: var(--surface);
		box-shadow: 0 0 0 2px var(--surface);
		cursor: help;
	}
	.bank-mark.off {
		background: var(--warning);
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.account.dragging {
		opacity: 0.4;
	}
	.account.drop-before {
		box-shadow: inset 0 2px 0 var(--accent);
	}
	.account.drop-after {
		box-shadow: inset 0 -2px 0 var(--accent);
	}
	.toast-spot {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 20px;
		display: flex;
		justify-content: center;
		pointer-events: none;
		z-index: 50;
		padding: 0 16px;
	}
	.toast {
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: 12px;
		max-width: 560px;
		padding: 8px 8px 8px 16px;
		background: var(--text);
		color: var(--bg);
		border-radius: 10px;
		box-shadow: 0 6px 24px rgb(0 0 0 / 0.25);
		font-size: 0.92rem;
		animation: rise 0.18s ease-out;
	}
	.toast-text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.toast button {
		font: inherit;
		font-weight: 600;
		color: inherit;
		background: none;
		border: 1px solid color-mix(in srgb, var(--bg) 35%, transparent);
		border-radius: 6px;
		padding: 3px 12px;
		cursor: pointer;
	}
	.toast button.toast-close {
		border: none;
		padding: 3px 6px;
		font-size: 1.1rem;
		line-height: 1;
		opacity: 0.7;
	}
	@keyframes rise {
		from {
			transform: translateY(8px);
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.toast {
			animation: none;
		}
	}
	.shell {
		display: grid;
		grid-template-columns: 288px 1fr;
		min-height: 100vh;
	}
	.topbar {
		display: none;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 8px;
		font-weight: 700;
		font-size: 1.15rem;
		text-decoration: none;
		padding: 4px 8px 16px;
	}
	.brand-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding-bottom: 12px;
	}
	.brand-row .brand {
		padding-bottom: 4px;
	}
	.undo {
		display: flex;
		gap: 2px;
		margin-left: auto;
		padding-right: 4px;
	}
	.undo button {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		padding: 0;
		color: var(--text-2);
		background: none;
		border: 1px solid transparent;
		border-radius: 6px;
		cursor: pointer;
	}
	.undo button:hover:not(:disabled) {
		color: var(--text);
		background: var(--surface-2);
		border-color: var(--line);
	}
	.undo button:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.undo svg {
		width: 16px;
		height: 16px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.undo-what {
		margin: -8px 8px 12px;
		font-size: 0.75rem;
		color: var(--text-2);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.undo-what.problem {
		color: var(--negative);
	}
	.sidebar {
		background: var(--surface);
		border-right: 1px solid var(--line);
		padding: 20px 12px 0;
		position: sticky;
		top: 0;
		height: 100vh;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
	}
	/* You and Settings: always at the bottom, however long the account list. */
	.foot {
		position: sticky;
		bottom: 0;
		margin-top: auto;
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 10px 0 12px;
		background: var(--surface);
		border-top: 1px solid var(--line);
	}
	.foot a {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 8px;
		border-radius: 6px;
		text-decoration: none;
		font-size: 0.92rem;
	}
	.foot a:hover {
		background: var(--surface-2);
	}
	.foot a[aria-current='page'] {
		background: var(--accent-soft);
		font-weight: 600;
	}
	.me {
		flex: 1;
		min-width: 0;
	}
	.initial {
		flex: none;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		background: var(--accent-soft);
		color: var(--accent);
		font-size: 0.8rem;
		font-weight: 700;
	}
	.gear {
		color: var(--text-2);
	}
	.gear svg {
		width: 17px;
		height: 17px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.section {
		margin-bottom: 18px;
	}
	.add-account {
		margin-top: 10px;
	}
	.add-account .none {
		margin: 0 8px 4px;
		font-size: 0.88rem;
	}
	.add-link {
		display: block;
		padding: 6px 8px;
		border-radius: 6px;
		text-decoration: none;
		font-size: 0.92rem;
		color: var(--link, var(--accent));
	}
	.add-link:hover {
		background: var(--surface-2);
	}
	.add-link[aria-current='page'] {
		background: var(--accent-soft);
		font-weight: 600;
	}
	.section-head {
		display: flex;
		justify-content: space-between;
		/* Sentence case, like the rest of the app; set apart by weight and colour. */
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--text-2);
		padding: 0 8px 6px;
	}
	summary.section-head {
		cursor: pointer;
	}
	.account {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 8px;
		border-radius: 6px;
		text-decoration: none;
		font-size: 0.92rem;
	}
	.account:hover {
		background: var(--surface-2);
	}
	.account[aria-current='page'] {
		background: var(--accent-soft);
		font-weight: 600;
	}
	.budget {
		margin-bottom: 14px;
	}
	/* Looks like the links around it; it just opens and closes. */
	button.more-toggle {
		width: 100%;
		border: none;
		background: none;
		font: inherit;
		font-size: 0.92rem;
		color: var(--text);
		text-align: left;
		cursor: pointer;
	}
	button.more-toggle:hover {
		background: var(--surface-2);
	}
	.more-toggle svg {
		width: 15px;
		height: 15px;
		fill: none;
		stroke: var(--text-2);
		stroke-width: 2;
	}
	.more-toggle[aria-expanded='true'] svg {
		transform: rotate(180deg);
	}
	.sub-page {
		padding-left: 22px;
	}
	.badge {
		font-size: 0.75rem;
		font-weight: 600;
		background: var(--accent);
		color: var(--surface);
		border-radius: 10px;
		padding: 1px 8px;
	}
	/* Under a split account or shared pot: what's owed, hanging from the account's icon on
	   a thread in the shared colour, so shared money reads as part of its account. */
	.partner {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		margin: -4px 0 4px 18px;
		padding: 5px 8px 3px 20px;
		border-left: 2px solid color-mix(in srgb, var(--shared) 55%, transparent);
		border-radius: 0 6px 6px 0;
		font-size: 0.8rem;
		color: var(--shared);
		text-decoration: none;
	}
	.partner:hover {
		background: var(--shared-soft);
	}
	.partner.nudge {
		font-weight: 600;
	}
	/* A long account name wraps to a second line rather than being cut off; only a very
	   long one (three lines or more) ends in "…". The full name is in the tooltip. */
	.account .name {
		flex: 1;
		min-width: 0;
		white-space: normal;
		line-height: 1.25;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow-wrap: anywhere;
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	main {
		/* Where pinned headers stop: the top of the window, or below the phone's top bar. */
		--pin-top: 0px;
		/* The page's side padding, for bars that run edge to edge. */
		--page-pad-x: 32px;
		/* An account page's slim bar of name and balance. */
		--pinned-height: 52px;
		min-width: 0;
		padding: 28px var(--page-pad-x);
		/* Lets pages lay themselves out by the room they have (TransactionRow). */
		container: page / inline-size;
	}

	@media (max-width: 760px) {
		.shell {
			grid-template-columns: 1fr;
		}
		.topbar {
			display: flex;
			justify-content: space-between;
			align-items: center;
			padding: 12px 16px;
			background: var(--surface);
			border-bottom: 1px solid var(--line);
			position: sticky;
			top: 0;
			z-index: 2;
		}
		.topbar .brand {
			padding: 0;
		}
		.menu {
			font: inherit;
			background: var(--surface-2);
			color: var(--text);
			border: 1px solid var(--line);
			border-radius: 6px;
			padding: 6px 12px;
		}
		.desktop {
			display: none;
		}
		.sidebar {
			display: none;
			position: static;
			height: auto;
			border-right: none;
			border-bottom: 1px solid var(--line);
		}
		.sidebar.open {
			display: flex;
		}
		main {
			--pin-top: 58px;
			--page-pad-x: 16px;
			padding: 20px var(--page-pad-x);
		}
	}
</style>
