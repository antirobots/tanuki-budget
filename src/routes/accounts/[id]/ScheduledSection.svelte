<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import CategoryPicker, { type PickerGroup } from '#lib/components/CategoryPicker.svelte';
	import { plainAmount, shortDate } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import { nextDate, REPEATS, repeatWords } from '#lib/schedules.ts';
	import type { Schedule } from '#lib/server/scheduled.ts';

	interface Props {
		schedules: Schedule[];
		categories: PickerGroup[];
		/** Budget accounts need a category; tracking accounts don't have one. */
		onBudget: boolean;
		/** On a shared account, money coming in is the partner's (no category). */
		shared: boolean;
		/** This account, and the others a transfer can go to or come from. */
		accountId: number;
		accounts: { id: number; name: string; onBudget: boolean; closed: boolean }[];
		today: string;
		submit: SubmitFunction;
		busy: boolean;
	}
	let { schedules, categories, onBudget, shared, accountId, accounts, today, submit, busy }: Props =
		$props();
	const others = $derived(accounts.filter((x) => !x.closed && x.id !== accountId));

	/** Folded away or not (remembered on this device). */
	let open = $state(true);
	$effect(() => {
		try {
			open = localStorage.getItem('tanuki.scheduledOpen') !== '0';
		} catch {
			/* private window: stays open */
		}
	});
	function toggle() {
		open = !open;
		try {
			localStorage.setItem('tanuki.scheduledOpen', open ? '1' : '0');
		} catch {
			/* not remembered */
		}
	}

	interface Draft {
		id: number | null;
		date: string;
		payee: string;
		memo: string;
		amount: string;
		direction: 'out' | 'in';
		categoryId: number | null;
		repeat: string;
		kind: 'payment' | 'transfer';
		transferAccountId: number | null;
	}
	/** A category is needed when the money enters or leaves the budget. */
	function needsCategory(d: Draft) {
		if (d.kind === 'payment') return onBudget && !(shared && d.direction === 'in');
		const other = others.find((x) => x.id === d.transferAccountId);
		return !!other && other.onBudget !== onBudget;
	}
	/** The schedule being added or changed, if any. */
	let draft: Draft | null = $state(null);

	function edit(s: Schedule) {
		draft = {
			id: s.id,
			date: s.nextDate,
			payee: s.payee,
			memo: s.memo,
			amount: plainAmount(Math.abs(s.amount)),
			direction: s.amount < 0 ? 'out' : 'in',
			categoryId: s.categoryId,
			repeat: `${s.every}:${s.unit}`,
			kind: s.transferAccountId ? 'transfer' : 'payment',
			transferAccountId: s.transferAccountId
		};
		open = true;
	}
	function add() {
		draft = {
			id: null,
			date: today,
			payee: '',
			memo: '',
			amount: '',
			direction: 'out',
			categoryId: null,
			repeat: '1:month',
			kind: 'payment',
			transferAccountId: null
		};
		open = true;
	}

	let section: HTMLElement | undefined = $state();

	/** "Make it repeat…" on a transaction: a new schedule like it, from a month after it. */
	export function startFrom(t: {
		date: string;
		payee: string;
		memo: string;
		amount: number;
		partnerShare: number;
		lines: { categoryId: number | null }[];
	}) {
		let date = t.date;
		const day = Number(t.date.slice(8));
		do date = nextDate(date, 1, 'month', day);
		while (date <= today);
		draft = {
			id: null,
			date,
			payee: t.payee,
			memo: t.memo,
			amount: plainAmount(Math.abs(t.amount)),
			direction: t.amount < 0 ? 'out' : 'in',
			categoryId: t.lines.length === 1 ? t.lines[0].categoryId : null,
			repeat: '1:month',
			kind: 'payment',
			transferAccountId: null
		};
		open = true;
		requestAnimationFrame(() => section?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
	}

	/** Close the form once what it saved went through. */
	const saving: SubmitFunction = (input) => {
		const after = submit(input);
		return async (opts) => {
			if (typeof after === 'function') await after(opts);
			if (opts.result.type === 'success') draft = null;
		};
	};
	const toCheck = $derived(schedules.filter((s) => s.needsCheck).length);
</script>

{#snippet editor(d: Draft)}
	<form method="POST" action="?/schedule" use:enhance={saving} class="editor">
		{#if d.id}<input type="hidden" name="id" value={d.id} />{/if}
		<label class="f-date"
			><span>Next date</span><input type="date" name="date" bind:value={d.date} required /></label
		>
		<label class="f-kind"
			><span>Type</span>
			<select name="kind" bind:value={d.kind}>
				<option value="payment">Payment</option>
				<option value="transfer">Transfer</option>
			</select>
		</label>
		{#if d.kind === 'transfer'}
			<label class="f-payee"
				><span>{d.direction === 'out' ? 'To account' : 'From account'}</span>
				<select name="transfer" bind:value={d.transferAccountId} required>
					<option value={null} disabled>Choose an account</option>
					{#each others as x (x.id)}<option value={x.id}>{x.name}</option>{/each}
				</select>
			</label>
		{:else}
			<label class="f-payee"
				><span>Payee</span><input
					name="payee"
					bind:value={d.payee}
					required
					autocomplete="off"
				/></label
			>
		{/if}
		{#if needsCategory(d)}
			<div class="f-cat">
				<span>Category</span>
				<CategoryPicker groups={categories} bind:value={d.categoryId} name="category" />
			</div>
		{/if}
		<label class="f-dir"
			><span>Money</span>
			<select name="direction" bind:value={d.direction}>
				<option value="out">Going out</option>
				<option value="in">Coming in</option>
			</select>
		</label>
		<label class="f-amount"
			><span>Amount</span><input
				name="amount"
				inputmode="decimal"
				bind:value={d.amount}
				placeholder="0.00"
				required
			/></label
		>
		<label class="f-repeat"
			><span>Repeats</span>
			<select name="repeat" bind:value={d.repeat}>
				{#each REPEATS as [every, unit, words] (`${every}:${unit}`)}
					<option value="{every}:{unit}">{words}</option>
				{/each}
			</select>
		</label>
		<label class="f-memo"><span>Memo</span><input name="memo" bind:value={d.memo} /></label>
		<div class="buttons">
			<button class="primary" disabled={busy}>{d.id ? 'Save' : 'Add'}</button>
			<button type="button" onclick={() => (draft = null)}>Cancel</button>
			{#if d.id}
				<button class="link danger" formaction="?/scheduleDelete" formnovalidate disabled={busy}
					>Delete</button
				>
			{/if}
		</div>
	</form>
{/snippet}

{#if schedules.length || draft}
	<section class="scheduled" bind:this={section}>
		<div class="head">
			<button type="button" class="fold" aria-expanded={open} onclick={toggle}>
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
				Scheduled
				<span class="count">{schedules.length}</span>
				{#if toCheck}<span class="check-count">{toCheck} to check</span>{/if}
			</button>
			<button type="button" class="link" onclick={add} aria-label="Add scheduled transaction"
				><span class="wide">Add scheduled transaction</span><span class="narrow">Add</span></button
			>
		</div>
		{#if open}
			{#if draft && draft.id === null}{@render editor(draft)}{/if}
			{#each schedules as s (s.id)}
				{#if draft && draft.id === s.id}
					{@render editor(draft)}
				{:else}
					<div class="row" class:to-check={s.needsCheck}>
						<button type="button" class="main" onclick={() => edit(s)} title="Change">
							<span class="date">{shortDate(s.nextDate, today)}</span>
							<span class="who">
								<span class="payee">{s.payee}</span>
								<span class="repeat">
									<svg viewBox="0 0 24 24" aria-hidden="true"
										><path
											d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"
										/></svg
									>{repeatWords(s.every, s.unit)}{s.memo ? ` · ${s.memo}` : ''}
								</span>
							</span>
							<span class="cat"
								>{s.categoryName ??
									(onBudget && !s.transferAccountId ? 'Needs a category' : '')}</span
							>
							<span class="num amount" class:neg={s.amount < 0}>{formatMoney(s.amount)}</span>
						</button>
						{#if s.needsCheck}
							<form method="POST" action="?/scheduleOk" use:enhance={submit} class="check">
								<input type="hidden" name="id" value={s.id} />
								<span
									>From YNAB, which didn't say how often it repeats. Tanuki's guess: <strong
										>{repeatWords(s.every, s.unit).toLowerCase()}</strong
									>, next on {shortDate(s.nextDate, today)}. It isn't entered until you've checked
									it.</span
								>
								<button class="small" disabled={busy}>Looks right</button>
								<button type="button" class="link" onclick={() => edit(s)}>Change</button>
								<button class="link danger" formaction="?/scheduleDelete" disabled={busy}
									>Delete</button
								>
							</form>
						{/if}
					</div>
				{/if}
			{/each}
		{/if}
	</section>
{:else}
	<div class="none">
		<button type="button" class="link" onclick={add}>Add scheduled transaction</button>
	</div>
{/if}

<style>
	.scheduled {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		margin-bottom: 14px;
		overflow: hidden;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 10px;
		background: var(--surface-2);
	}
	.fold {
		display: flex;
		align-items: center;
		gap: 6px;
		border: none;
		background: none;
		font: inherit;
		font-weight: 600;
		color: var(--text);
		cursor: pointer;
		padding: 4px 2px;
	}
	.fold svg {
		width: 16px;
		height: 16px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		transition: transform 0.15s;
	}
	.fold[aria-expanded='true'] svg {
		transform: rotate(90deg);
	}
	.count {
		font-weight: 500;
		color: var(--text-2);
		font-size: 0.85rem;
	}
	.check-count {
		font-size: 0.75rem;
		font-weight: 500;
		color: var(--warning);
		background: var(--warning-soft);
		border-radius: 999px;
		padding: 0 8px;
		white-space: nowrap;
	}
	.narrow {
		display: none;
	}
	.row {
		border-top: 1px solid var(--line);
	}
	.main {
		display: grid;
		grid-template-columns: 56px minmax(0, 1fr) 220px 110px;
		gap: 12px;
		align-items: center;
		width: 100%;
		padding: 8px 12px;
		border: none;
		background: none;
		font: inherit;
		color: var(--text-2);
		text-align: left;
		cursor: pointer;
	}
	.main:hover {
		background: var(--surface-2);
	}
	.date {
		font-size: 0.9rem;
	}
	.who {
		display: grid;
		min-width: 0;
	}
	.payee {
		color: var(--text);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.repeat {
		display: flex;
		align-items: center;
		gap: 4px;
		font-size: 0.78rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.repeat svg {
		flex: none;
		width: 12px;
		height: 12px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
	}
	.cat {
		font-size: 0.9rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.amount {
		color: var(--text);
	}
	.amount.neg {
		color: var(--negative);
	}
	.to-check .main {
		background: var(--warning-soft);
	}
	.check {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 10px;
		padding: 6px 12px 10px 80px;
		background: var(--warning-soft);
		font-size: 0.85rem;
	}
	.check span {
		flex: 1 1 300px;
	}
	.editor {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
		gap: 10px 12px;
		padding: 12px;
		border-top: 1px solid var(--line);
		background: var(--bg);
	}
	.editor label,
	.editor .f-cat {
		display: grid;
		gap: 3px;
		font-size: 0.85rem;
	}
	.editor label > span,
	.editor .f-cat > span {
		color: var(--text-2);
	}
	.f-payee,
	.f-cat,
	.f-memo {
		grid-column: span 2;
	}
	.buttons {
		grid-column: 1 / -1;
		display: flex;
		gap: 8px;
		align-items: center;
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
		min-width: 0;
	}
	.buttons button,
	.check .small {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 5px 12px;
		cursor: pointer;
	}
	.check .small {
		padding: 2px 10px;
	}
	.buttons .primary {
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
		cursor: pointer;
	}
	.link:hover:not(:disabled) {
		background: var(--accent-soft);
	}
	.buttons .link,
	.check .link {
		border: none;
	}
	.link.danger {
		color: var(--negative);
	}
	.link.danger:hover:not(:disabled) {
		background: var(--negative-soft);
	}
	.none {
		display: flex;
		justify-content: flex-end;
		margin-bottom: 6px;
	}
	/* Like TransactionRow: laid out by the room the page has beside the sidebar, with the
	   same column widths so the list lines up with the transactions under it. */
	@container page (min-width: 720px) and (max-width: 880px) {
		.main {
			grid-template-columns: 56px minmax(0, 1fr) 180px 92px;
			gap: 10px;
		}
	}
	@container page (max-width: 719px) {
		.wide {
			display: none;
		}
		.narrow {
			display: inline;
		}
		.main {
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas: 'who amount' 'date cat';
		}
		.who {
			grid-area: who;
		}
		.amount {
			grid-area: amount;
		}
		.date {
			grid-area: date;
		}
		.cat {
			grid-area: cat;
			text-align: right;
		}
		.check {
			padding-left: 12px;
		}
		.f-payee,
		.f-cat,
		.f-memo {
			grid-column: 1 / -1;
		}
	}
</style>
