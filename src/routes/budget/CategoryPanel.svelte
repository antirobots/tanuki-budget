<script lang="ts">
	import type { ActivityItem } from '#lib/server/budget/activity.ts';
	import ActivityList from './ActivityList.svelte';
	import { act } from '#lib/forms.ts';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { formatMoney } from '#lib/money.ts';
	import type { AutoAssign } from '#lib/server/budget/autoassign.ts';
	import type { BudgetCategory, BudgetGroup } from '#lib/server/budget/budget.ts';
	import AutoAssignList from './AutoAssign.svelte';
	import IconField from './IconField.svelte';
	import NoteForm from './NoteForm.svelte';
	import TargetForm from './TargetForm.svelte';
	import { monthLabel } from '#lib/format.ts';
	import { dayLabel, dueSoon, targetWhat } from './labels.ts';

	interface Props {
		category: BudgetCategory;
		groups: BudgetGroup[];
		month: string;
		current: string;
		today: string;
		unused: boolean;
		/** This month's transactions in the category. */
		items: ActivityItem[];
		values: Record<number, Record<AutoAssign, number>>;
		submit: SubmitFunction;
		busy: boolean;
		onclose: () => void;
	}
	let {
		category: c,
		groups,
		month,
		current,
		today,
		unused,
		items,
		values,
		submit,
		busy,
		onclose
	}: Props = $props();

	let editingTarget = $state(false);
	$effect(() => {
		// A different category: start with the target shown, not the form.
		void c.id;
		editingTarget = false;
	});

	const leftOver = $derived(c.available - c.assigned - c.activity);
	const t = $derived(c.target);
	const soon = $derived(t ? dueSoon(t, month, current, today) : null);
	const groupOf = $derived(groups.find((g) => g.categories.some((x) => x.id === c.id)));
	const status = $derived(
		!t
			? null
			: t.needed === 0
				? {
						text:
							t.kind === 'yearly' || t.kind === 'by_date'
								? "You're on track"
								: "You've met your target",
						ok: true
					}
				: { text: `${formatMoney(t.needed)} more needed this month`, ok: false }
	);
</script>

<header class="panel-head">
	<span class="title">
		<IconField action={act('catIcon')} fields={{ category: c.id }} icon={c.icon} {submit} />
		<h2>{c.name}</h2>
	</span>
	<button type="button" class="close" aria-label="Close" onclick={onclose}>×</button>
</header>

<section>
	<div class="line big">
		<span>Available</span>
		<span
			class="pill"
			class:pos={c.available > 0 && !t?.needed}
			class:short={c.available >= 0 && !!t?.needed}
			class:neg={c.available < 0 && c.kind !== 'pot'}>{formatMoney(c.available)}</span
		>
	</div>
	{#if c.kind === 'pot'}
		<p class="pot-note">
			{c.available > 0
				? 'What you owe the pot: your share of its bills, less what you sent in.'
				: c.available < 0
					? `You're ${formatMoney(-c.available)} ahead: you sent in more than your share.`
					: 'You’re even with the pot.'}
			{#if c.cardAccountId}<a href="/accounts/{c.cardAccountId}">Top up, release or take back</a
				>{/if}
		</p>
		<div class="line">
			<span>Left over from last month</span><span class="num">{formatMoney(leftOver)}</span>
		</div>
		<div class="line">
			<span>Assigned this month</span><span class="num">{formatMoney(c.assigned)}</span>
		</div>
		<div class="line">
			<span>Your share of bills, less transfers in</span><span class="num"
				>{formatMoney(c.activity)}</span
			>
		</div>
	{:else if c.cardBalance !== null}
		<div class="line">
			<span>Card balance</span><span class="num">{formatMoney(c.cardBalance)}</span>
		</div>
		<div class="line">
			<span>Left over from last month</span><span class="num">{formatMoney(leftOver)}</span>
		</div>
		<div class="line">
			<span>Assigned this month</span><span class="num">{formatMoney(c.assigned)}</span>
		</div>
		<div class="line">
			<span>Card spending and payments</span><span class="num">{formatMoney(c.activity)}</span>
		</div>
	{:else}
		<div class="line">
			<span>Left over from last month</span><span class="num">{formatMoney(leftOver)}</span>
		</div>
		<div class="line">
			<span>Assigned this month</span><span class="num">{formatMoney(c.assigned)}</span>
		</div>
		<div class="line">
			<span>Cash spending</span><span class="num">{formatMoney(c.activity - c.onCredit)}</span>
		</div>
		<div class="line">
			<span>Credit spending</span><span class="num">{formatMoney(c.onCredit)}</span>
		</div>
	{/if}
</section>

{#if c.kind === 'regular'}
	<section>
		<h3>Target</h3>
		{#if editingTarget}
			<TargetForm category={c} {submit} oncancel={() => (editingTarget = false)} />
		{:else if t && status}
			<p class="what">{targetWhat(t)}</p>
			<div class="progress" aria-hidden="true">
				<i style="width: {Math.round(t.progress * 100)}%" class:done={status.ok}></i>
			</div>
			<p class="status" class:short={!status.ok}>
				{status.text}{#if soon}<strong> · {soon}</strong>{/if}
			</p>
			{#if t.extra}
				<p class="extra">
					{formatMoney(t.extra)} more than needed. "Overfunded" under Auto-assign moves it back to Ready
					to Assign.
				</p>
			{/if}
			{#if t.kind === 'weekly' || t.kind === 'biweekly'}
				<div class="line">
					<span>{t.times} {t.kind === 'weekly' ? 'weeks' : 'payments'} this month</span>
					<span class="num">{formatMoney(t.perMonth)}</span>
				</div>
			{:else if t.kind === 'yearly' || t.kind === 'by_date' || (t.everyMonths ?? 1) > 1}
				<div class="line">
					<span>Needed by {t.dueOn ? dayLabel(t.dueOn, true) : monthLabel(t.due!)}</span><span
						class="num">{formatMoney(t.amount)}</span
					>
				</div>
				<div class="line">
					<span>A month until then</span><span class="num">{formatMoney(t.perMonth)}</span>
				</div>
			{:else}
				<div class="line">
					<span>Needed this month</span><span class="num">{formatMoney(t.perMonth)}</span>
				</div>
			{/if}
			<div class="line">
				<span>To go this month</span><span class="num">{formatMoney(t.needed)}</span>
			</div>
			<button type="button" class="wide" onclick={() => (editingTarget = true)}>Edit target</button>
		{:else}
			<p class="muted">No target.</p>
			<button type="button" class="wide" onclick={() => (editingTarget = true)}>Set a target</button
			>
		{/if}
	</section>
{/if}

<section>
	<h3>Transactions this month</h3>
	<ActivityList {items} {today} />
</section>

<section>
	<h3>Auto-assign</h3>
	<AutoAssignList {month} categories={[c]} ids={[c.id]} {values} {submit} {busy} />
</section>

<section>
	<h3>Note</h3>
	<NoteForm action={act('categoryNote')} fields={{ category: c.id }} note={c.note} {submit} />
</section>

<section>
	<h3>Category</h3>
	<form method="POST" action={act('catSave')} use:enhance={submit} class="stack">
		<input type="hidden" name="category" value={c.id} />
		<label><span>Name</span><input name="name" value={c.name} required /></label>
		<label>
			<span>Group</span>
			<select name="group">
				{#each groups.filter((g) => !g.hidden || g.id === groupOf?.id) as g (g.id)}
					<option value={g.id} selected={g.id === groupOf?.id}>{g.name}</option>
				{/each}
			</select>
		</label>
		<button>Save</button>
	</form>
	<div class="actions">
		<form method="POST" action={act('catOrder')} use:enhance={submit}>
			<input type="hidden" name="category" value={c.id} />
			<button name="step" value="-1" aria-label="Move up">↑ Up</button>
			<button name="step" value="1" aria-label="Move down">↓ Down</button>
		</form>
		{#if c.kind === 'regular'}
			<form method="POST" action={act('catHide')} use:enhance={submit}>
				<input type="hidden" name="category" value={c.id} />
				<button name="hidden" value={c.hidden ? '0' : '1'}>{c.hidden ? 'Show' : 'Hide'}</button>
			</form>
		{/if}
		{#if unused}
			<form method="POST" action={act('catDelete')} use:enhance={submit}>
				<input type="hidden" name="category" value={c.id} />
				<button class="danger">Delete</button>
			</form>
		{/if}
	</div>
</section>

<style>
	.pot-note {
		margin: 4px 0 8px;
		font-size: 0.85rem;
		color: var(--text-2);
	}
	.title {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.what {
		margin: 0 0 6px;
		font-weight: 600;
	}
	.status {
		margin: 6px 0;
		color: var(--accent);
	}
	.status.short {
		color: var(--warning);
	}
	.extra {
		margin: 4px 0 6px;
		font-size: 0.85rem;
		color: var(--extra);
	}
	.progress {
		height: 6px;
		border-radius: 3px;
		background: var(--surface-2);
	}
	.progress i {
		display: block;
		height: 6px;
		border-radius: 3px;
		background: var(--text-2);
	}
	.progress i.done {
		background: var(--accent);
	}
	.wide {
		width: 100%;
		margin-top: 8px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 8px;
	}
	.actions form {
		display: flex;
		gap: 6px;
	}
</style>
