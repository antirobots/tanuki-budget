<script lang="ts">
	import { paceText, paceWarns } from '#lib/pace.ts';
	import { enhance } from '$app/forms';
	import CategoryPicker from '#lib/components/CategoryPicker.svelte';
	import GuideCard from '#lib/components/GuideCard.svelte';
	import { keepPage, type FormState, act } from '#lib/forms.ts';
	import { formatMoney } from '#lib/money.ts';
	import { monthLabel, plainAmount } from '#lib/format.ts';
	import type { BudgetCategory, BudgetGroup } from '#lib/server/budget/budget.ts';
	import ActivityList from './ActivityList.svelte';
	import CategoryPanel from './CategoryPanel.svelte';
	import GroupPanel from './GroupPanel.svelte';
	import MonthPanel from './MonthPanel.svelte';
	import { dueSoon, targetLine, targetShort, typed } from './labels.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const ui: FormState = $state({ busy: false, problem: null });
	const keep = keepPage(ui, (action, ok) => {
		if (!ok) return;
		if (action.searchParams.has('/move')) moving = null;
		if (action.searchParams.has('/groupAdd')) newGroup = '';
		// A deleted or hidden category leaves the selection.
		if (action.searchParams.has('/catDelete') || action.searchParams.has('/catHide')) selected = [];
		if (action.searchParams.has('/groupHide')) focusGroup = null;
	});

	// What the side panel shows: one category, several ticked ones, a group, or the month.
	let selected: number[] = $state([]);
	let focusGroup: number | null = $state(null);
	let newGroup = $state('');
	/** The month bar's height: the column names pin just under it. */
	let headHeight = $state(0);

	const allCategories = $derived(
		data.started ? data.budget.groups.flatMap((g) => g.categories) : []
	);
	const selectedCategories = $derived(
		selected
			.map((id) => allCategories.find((c) => c.id === id))
			.filter((c): c is BudgetCategory => !!c)
	);
	const focusedGroup = $derived(
		data.started && focusGroup !== null
			? (data.budget.groups.find((g) => g.id === focusGroup) ?? null)
			: null
	);
	/** On a narrow screen the panel opens over the list while something is chosen. */
	const panelOpen = $derived(!!focusedGroup || selectedCategories.length > 0);

	function choose(c: BudgetCategory) {
		focusGroup = null;
		moving = null;
		selected = selected.length === 1 && selected[0] === c.id ? [] : [c.id];
	}
	function tick(c: BudgetCategory, on: boolean) {
		focusGroup = null;
		selected = on ? [...selected, c.id] : selected.filter((id) => id !== c.id);
	}
	function chooseGroup(g: BudgetGroup) {
		selected = [];
		moving = null;
		focusGroup = focusGroup === g.id ? null : g.id;
	}
	function clearPanel() {
		selected = [];
		focusGroup = null;
	}

	const allGroups = $derived(data.started ? data.budget.groups : []);
	const hiddenGroups = $derived(allGroups.filter((g) => g.hidden));
	const hiddenCategories = $derived(
		allGroups
			.filter((g) => !g.hidden)
			.flatMap((g) => g.categories.filter((c) => c.hidden).map((c) => ({ ...c, group: g.name })))
	);

	/** Hidden categories only show (in their own group) while they still hold money. */
	const shown = $derived.by((): BudgetGroup[] => {
		if (!data.started) return [];
		const visible = data.budget.groups
			.filter((g) => !g.hidden)
			.map((g) => ({ ...g, categories: g.categories.filter((c) => !c.hidden) }));
		const hidden = data.budget.groups
			.flatMap((g) => g.categories)
			.filter((c) => c.hidden && (c.available !== 0 || c.activity !== 0 || c.assigned !== 0));
		if (hidden.length)
			visible.push({
				id: -1,
				name: 'Hidden categories',
				icon: null,
				hidden: true,
				categories: hidden,
				assigned: hidden.reduce((s, c) => s + c.assigned, 0),
				activity: hidden.reduce((s, c) => s + c.activity, 0),
				available: hidden.reduce((s, c) => s + c.available, 0)
			});
		return visible;
	});

	/** The "move money" panel, open under one category. */
	/** The category whose transactions are shown under its row (click its Activity). */
	let showingActivity: number | null = $state(null);

	let moving: {
		id: number;
		direction: 'to' | 'from';
		amount: string;
		other: number | null;
	} | null = $state(null);

	function openMove(c: BudgetCategory) {
		if (moving?.id === c.id) {
			moving = null;
			return;
		}
		moving = {
			id: c.id,
			// Overspent: cover it from somewhere. Money left: move it somewhere.
			direction: c.available < 0 ? 'from' : 'to',
			amount: c.available === 0 ? '' : plainAmount(c.available),
			// A red one is covered from Ready to Assign unless you pick something else.
			other: status(c) === 'neg' ? (data.budget?.readyToAssignId ?? null) : null
		};
	}

	// Simple line chevrons (drawn here, so no icon library is needed).
	const chevron = (d: string) =>
		`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
	const CHEVRON_LEFT = chevron('M15 18l-6-6 6-6');
	const CHEVRON_RIGHT = chevron('M9 18l6-6-6-6');

	/** Status colour, as in YNAB: green funded, yellow short of its target, red overspent.
	 * A pot's category below zero means you're ahead, which is never red. */
	const status = (c: BudgetCategory) =>
		c.kind === 'pot'
			? c.available > 0
				? 'pos'
				: 'zero'
			: c.available < 0
				? 'neg'
				: c.target?.needed
					? 'short'
					: c.available > 0
						? 'pos'
						: 'zero';

	/** A click anywhere on a row chooses it, except on its own controls. */
	const onControl = (e: MouseEvent) =>
		!!(e.target as HTMLElement).closest('input, button, a, select, textarea, label, form');

	function submitOnEnter(e: KeyboardEvent) {
		if (e.key !== 'Enter') return;
		e.preventDefault();
		(e.currentTarget as HTMLInputElement).blur();
	}
</script>

<svelte:head><title>Budget · Tanuki</title></svelte:head>

<svelte:window
	onkeydown={(e) => {
		if (
			e.key === 'Escape' &&
			panelOpen &&
			!(e.target as HTMLElement).closest('input, select, textarea')
		)
			clearPanel();
	}}
/>

{#if !data.started}
	<div class="card start">
		<h1>Start your budget</h1>
		<p>
			Tanuki works out your budget from a start month onward. Each category starts with the balance
			it had going into that month in your imported history, and anything already assigned to that
			month or later is kept. Money in your budget accounts that isn't in a category is Ready to
			Assign.
		</p>
		<p class="muted">Earlier months stay as imported history. This can't be undone from here.</p>
		<form method="POST" action={act('start')} use:enhance={keep}>
			<input type="hidden" name="month" value={data.current} />
			<button class="primary" disabled={ui.busy}
				>Start the budget in {monthLabel(data.current)}</button
			>
		</form>
	</div>
{:else}
	{@const b = data.budget}
	<div class="layout">
		<div class="main">
			<header class="head" bind:offsetHeight={headHeight}>
				<nav class="months" aria-label="Months">
					<div class="switcher">
						{#if data.prev}
							<a class="step" href="?month={data.prev}" aria-label="Previous month"
								>{@html CHEVRON_LEFT}</a
							>
						{:else}
							<span class="step off" title="The budget starts in {monthLabel(b.start)}"
								>{@html CHEVRON_LEFT}</span
							>
						{/if}
						<h1>{monthLabel(b.month)}</h1>
						{#if data.next}
							<a class="step" href="?month={data.next}" aria-label="Next month"
								>{@html CHEVRON_RIGHT}</a
							>
						{:else}
							<span class="step off">{@html CHEVRON_RIGHT}</span>
						{/if}
					</div>
					{#if b.month !== data.current}
						<a class="today" href="/budget">Today</a>
					{/if}
				</nav>
				<div class="rta" class:negative={b.readyToAssign < 0}>
					<strong class="num">{formatMoney(b.readyToAssign)}</strong>
					<span>{b.readyToAssign < 0 ? 'Assigned more than you have' : 'Ready to Assign'}</span>
				</div>
			</header>
			<!-- Under the sticky header, not above it: the header's negative margin would cover them. -->
			<GuideCard guide={data.guide} />
			{#if !data.accounts.length}
				<p class="muted no-accounts">
					Add an account to see money here to assign. <a href="/accounts/new">Add an account</a>
				</p>
			{/if}

			{#if data.pace && paceText(data.pace)}
				<a
					class="pace"
					class:warn={paceWarns(data.pace)}
					href="/insights/pace?month={b.month}"
					title="See the chart">{paceText(data.pace)}</a
				>
			{/if}

			{#if ui.problem}<p class="error" role="alert">{ui.problem}</p>{/if}
			{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}
			{#each data.health as issue (issue.key)}
				<section class="notice health" aria-label="Health check">
					<strong>{issue.title}</strong>
					<p>{issue.detail}</p>
					<div class="health-actions">
						{#if issue.fix}
							<form method="POST" action={act('healthFix')} use:enhance={keep}>
								<input type="hidden" name="key" value={issue.key} />
								<button class="primary" disabled={ui.busy}>{issue.fix.label}</button>
							</form>
						{/if}
						{#if issue.link}<a href={issue.link.href}>{issue.link.text}</a>{/if}
						<form method="POST" action={act('healthDismiss')} use:enhance={keep}>
							<input type="hidden" name="key" value={issue.key} />
							<button disabled={ui.busy} title="Hide this until the amount changes"
								>Leave it as it is</button
							>
						</form>
					</div>
				</section>
			{/each}
			{#if b.uncategorised.count}
				<p class="notice">
					{b.uncategorised.count}
					{b.uncategorised.count === 1 ? 'transaction needs' : 'transactions need'} a category ({formatMoney(
						b.uncategorised.amount
					)}). They aren't in the budget until they have one.
					<a href="/">Go to the Inbox</a>
				</p>
			{/if}

			<div class="table-wrap" style:--head-height="{headHeight}px">
				<table>
					<colgroup>
						<col class="tick" />
						<col />
						<col class="w" />
						<col class="w act" />
						<col class="w" />
					</colgroup>
					<thead>
						<tr>
							<th aria-label="Select"></th>
							<th>Category</th>
							<th class="num">Assigned</th>
							<th class="num act">Activity</th>
							<th class="num">Available</th>
						</tr>
					</thead>
					{#each shown as g (g.id)}
						<tbody>
							<tr
								class="group"
								class:chosen={focusGroup === g.id}
								onclick={(e) => {
									if (g.id > 0 && !onControl(e)) chooseGroup(g);
								}}
							>
								<td></td>
								<th scope="rowgroup">
									<span class="title">
										<span class="row-icon" aria-hidden="true">{g.icon ?? ''}</span>
										{#if g.id > 0}
											<button
												type="button"
												class="name-button"
												aria-pressed={focusGroup === g.id}
												title="Show this group in the panel"
												onclick={() => chooseGroup(g)}>{g.name}</button
											>
										{:else}
											<span>{g.name}</span>
										{/if}
									</span>
								</th>
								<td class="num" class:faint={g.assigned === 0}>{formatMoney(g.assigned)}</td>
								<td class="num act" class:faint={g.activity === 0}>{formatMoney(g.activity)}</td>
								<td class="num" class:faint={g.available === 0}>{formatMoney(g.available)}</td>
							</tr>
							{#each g.categories as c (c.id)}
								{@const soon = c.target
									? dueSoon(c.target, b.month, data.current, data.today)
									: null}
								<tr
									class="cat"
									class:chosen={selected.includes(c.id)}
									onclick={(e) => {
										if (!onControl(e)) choose(c);
									}}
								>
									<td class="tick">
										<input
											type="checkbox"
											checked={selected.includes(c.id)}
											onchange={(e) => tick(c, e.currentTarget.checked)}
											aria-label="Select {c.name}"
										/>
									</td>
									<td class="name">
										<span class="title">
											<span class="row-icon" aria-hidden="true">{c.icon ?? ''}</span>
											<button
												type="button"
												class="name-button"
												aria-pressed={selected.length === 1 && selected[0] === c.id}
												title="Show in the panel"
												onclick={() => choose(c)}>{c.name}</button
											>
										</span>
										{#if c.target}
											<div class="meta">
												<div class="bar" aria-hidden="true">
													<i style="width: {Math.round(c.target.progress * 100)}%" class={status(c)}
													></i>
												</div>
												<div class="sub one-line {status(c)}" title={targetLine(c.target)}>
													{targetShort(c.target)}
													{#if soon}<strong class="soon">· {soon}</strong>{/if}
												</div>
											</div>
											{#if c.target.extra}
												<div class="sub extra">
													{formatMoney(c.target.extra)} more than needed
												</div>
											{/if}
										{/if}
										{#if c.cardBalance !== null}
											<div class="sub muted">Card balance {formatMoney(c.cardBalance)}</div>
										{/if}
										{#if c.kind === 'pot'}
											<div class="sub muted">
												{c.available > 0
													? 'Owed to the pot'
													: c.available < 0
														? `You're ${formatMoney(-c.available)} ahead`
														: 'Even with the pot'}
											</div>
										{/if}
									</td>
									<td class="num">
										<form method="POST" action={act('assign')} use:enhance={keep}>
											<input type="hidden" name="month" value={b.month} />
											<input type="hidden" name="category" value={c.id} />
											<input
												class="assign"
												class:faint={c.assigned === 0}
												name="amount"
												inputmode="decimal"
												value={formatMoney(c.assigned)}
												aria-label="Assigned to {c.name}"
												onfocus={(e) => {
													// Shown as $1,168.40; typed into as 1168.40.
													e.currentTarget.value = typed(c.assigned);
													e.currentTarget.select();
												}}
												onblur={(e) => {
													if (e.currentTarget.value === typed(c.assigned))
														e.currentTarget.value = formatMoney(c.assigned);
												}}
												onkeydown={submitOnEnter}
												onchange={(e) => e.currentTarget.form?.requestSubmit()}
											/>
										</form>
									</td>
									<td class="num act">
										<button
											type="button"
											class="act-btn"
											class:faint={c.activity === 0}
											aria-expanded={showingActivity === c.id}
											title="Show this month's transactions"
											onclick={() => (showingActivity = showingActivity === c.id ? null : c.id)}
											>{formatMoney(c.activity)}</button
										>
									</td>
									<td class="num">
										<button
											type="button"
											class="pill {status(c)}"
											class:empty={c.available === 0}
											aria-expanded={moving?.id === c.id}
											title="Move money"
											onclick={() => openMove(c)}>{formatMoney(c.available)}</button
										>
									</td>
								</tr>
								{#if showingActivity === c.id}
									<tr class="activity-row">
										<td colspan="5">
											<ActivityList items={data.activity[c.id] ?? []} today={data.today} />
										</td>
									</tr>
								{/if}
								{#if moving?.id === c.id}
									<tr class="mover">
										<td colspan="5">
											<form method="POST" action={act('move')} use:enhance={keep}>
												<input type="hidden" name="month" value={b.month} />
												<input type="hidden" name="category" value={c.id} />
												<span>{moving.direction === 'from' ? 'Cover' : 'Move'}</span>
												<input
													class="amount"
													name="amount"
													inputmode="decimal"
													bind:value={moving.amount}
													placeholder="0.00"
													aria-label="Amount"
												/>
												<select
													name="direction"
													bind:value={moving.direction}
													aria-label="Direction"
												>
													<option value="to">to</option>
													<option value="from">from</option>
												</select>
												<span class="picker">
													<CategoryPicker
														groups={data.categories}
														bind:value={moving.other}
														name="other"
														label={moving.direction === 'to' ? 'Move to' : 'Take from'}
													/>
												</span>
												<button class="primary" disabled={ui.busy || !moving.other}>
													{moving.direction === 'from' ? 'Cover' : 'Move'}
												</button>
												<button type="button" onclick={() => (moving = null)}>Cancel</button>
											</form>
										</td>
									</tr>
								{/if}
							{/each}
						</tbody>
					{/each}
				</table>
			</div>

			<div class="below">
				<form method="POST" action={act('groupAdd')} use:enhance={keep}>
					<input
						name="name"
						bind:value={newGroup}
						placeholder="New group name"
						aria-label="New group name"
						required
					/>
					<button>Add group</button>
				</form>
				{#if hiddenGroups.length || hiddenCategories.length}
					<details>
						<summary>Hidden ({hiddenGroups.length + hiddenCategories.length})</summary>
						<ul class="hidden-list">
							{#each hiddenGroups as g (g.id)}
								<li>
									<span><strong>{g.name}</strong> <span class="muted">(group)</span></span>
									<form method="POST" action={act('groupHide')} use:enhance={keep}>
										<input type="hidden" name="group" value={g.id} />
										<button name="hidden" value="0">Show</button>
									</form>
								</li>
							{/each}
							{#each hiddenCategories as c (c.id)}
								<li>
									<span>{c.name} <span class="muted">in {c.group}</span></span>
									<form method="POST" action={act('catHide')} use:enhance={keep}>
										<input type="hidden" name="category" value={c.id} />
										<button name="hidden" value="0">Show</button>
									</form>
								</li>
							{/each}
						</ul>
					</details>
				{/if}
			</div>
		</div>

		<aside class="panel" class:open={panelOpen} aria-label="Details">
			{#if focusedGroup}
				<GroupPanel group={focusedGroup} submit={keep} onclose={clearPanel} />
			{:else if selectedCategories.length === 1}
				<CategoryPanel
					category={selectedCategories[0]}
					groups={allGroups}
					month={b.month}
					current={data.current}
					today={data.today}
					unused={data.unused.includes(selectedCategories[0].id)}
					items={data.activity[selectedCategories[0].id] ?? []}
					values={data.autoValues}
					submit={keep}
					busy={ui.busy}
					onclose={clearPanel}
				/>
			{:else}
				<MonthPanel
					budget={b}
					selected={selectedCategories}
					values={data.autoValues}
					submit={keep}
					busy={ui.busy}
					onclear={clearPanel}
				/>
			{/if}
		</aside>
	</div>
{/if}

<style>
	.no-accounts {
		margin: 0 0 12px;
	}
	button,
	select,
	input {
		font: inherit;
		color: var(--text);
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
	.error {
		color: var(--negative);
	}
	.notice {
		background: var(--surface);
		border: 1px solid var(--line);
		border-left: 3px solid var(--negative);
		padding: 8px 12px;
		font-size: 0.9rem;
	}
	.pace {
		display: inline-block;
		margin: 0 0 10px;
		font-size: 0.88rem;
		color: var(--text-2);
		text-decoration: none;
	}
	.pace:hover {
		text-decoration: underline;
	}
	.pace.warn {
		color: var(--warning);
	}
	.health {
		border-left-color: var(--warning);
		display: grid;
		gap: 6px;
		margin-bottom: 8px;
	}
	.health p {
		margin: 0;
		color: var(--text-2);
	}
	.health-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}
	.health-actions form {
		margin: 0;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 20px 24px;
	}
	.start {
		max-width: 640px;
	}
	.start h1 {
		margin-top: 0;
	}

	/* The list on the left, the panel on the right. */
	.layout {
		display: grid;
		/* Proportions like YNAB's: the list, then a panel about a third of the space. */
		grid-template-columns: minmax(0, 1fr) minmax(400px, 34%);
		gap: 20px;
		align-items: start;
	}
	.main {
		min-width: 0;
	}

	/* The month and Ready to Assign stay at the top while the list scrolls under them. */
	.head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 16px;
		flex-wrap: wrap;
		margin: -28px 0 16px;
		padding: 16px 0 12px;
		position: sticky;
		top: 0;
		z-index: 5;
		background: var(--bg);
		border-bottom: 1px solid var(--line);
	}
	.months {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	/* One rounded control: ‹ November 2026 › */
	.switcher {
		display: flex;
		align-items: center;
		gap: 4px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 999px;
		padding: 4px;
	}
	.switcher h1 {
		margin: 0;
		min-width: 9em;
		text-align: center;
		font-size: 1.45rem;
	}
	.step {
		display: inline-grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border-radius: 999px;
		color: var(--text);
		text-decoration: none;
		transition: background 0.15s;
	}
	a.step:hover {
		background: var(--surface-2);
	}
	.step.off {
		opacity: 0.3;
	}
	.today {
		font-size: 0.9rem;
		text-decoration: none;
		border: 1px solid var(--line);
		border-radius: 999px;
		padding: 6px 14px;
		background: var(--surface);
	}
	.today:hover {
		background: var(--surface-2);
	}
	.rta {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		background: var(--positive-soft);
		border-radius: var(--radius);
		padding: 8px 16px;
	}
	.rta strong {
		font-size: 1.4rem;
	}
	.rta span {
		font-size: 0.85rem;
	}
	.rta.negative {
		background: color-mix(in srgb, var(--negative) 15%, transparent);
		color: var(--negative);
	}
	/* Quiet on purpose: no box or row lines; group headings and hovering do the work. */
	.table-wrap {
		background: none;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		table-layout: fixed;
		font-size: 0.92rem;
	}
	col.tick {
		width: 34px;
	}
	col.w {
		width: 175px;
	}
	/* Pinned under the month bar while the list scrolls. */
	thead th {
		position: sticky;
		top: calc(var(--pin-top, 0px) + var(--head-height, 0px));
		z-index: 4;
		background: var(--bg);
		box-shadow: 0 1px 0 var(--line);
		text-align: left;
		font-size: 0.82rem;
		font-weight: 500;
		color: var(--text-2);
		padding: 4px 12px 6px;
	}
	th.num,
	td.num {
		text-align: right;
	}
	td {
		padding: 7px 12px;
		vertical-align: middle;
	}
	td.tick {
		padding: 7px 0 7px 12px;
	}
	tr.cat td:first-child {
		border-radius: 8px 0 0 8px;
	}
	tr.cat td:last-child {
		border-radius: 0 8px 8px 0;
	}
	/* Tick boxes appear when they're wanted: on hover, once ticked, or on a touch screen. */
	td.tick input {
		opacity: 0;
		transition: opacity 0.1s;
	}
	tr.cat:hover td.tick input,
	td.tick input:checked,
	td.tick input:focus-visible {
		opacity: 1;
	}
	@media (hover: none) {
		td.tick input {
			opacity: 1;
		}
	}
	.faint {
		opacity: 0.45;
	}
	/* In a group's heading, fade only the number, not the line under it. */
	.group td.faint {
		opacity: 1;
		color: color-mix(in srgb, var(--text-2) 50%, transparent);
	}
	/* Row amounts sit inside a box (the Assigned field, the Activity button, the Available
	   pill), each with its own inner space; headings and group totals get the same, so
	   every column's numbers line up. */
	table {
		--num-pad: 12px;
		--in-assign: 7px;
		--in-activity: 4px;
		--in-available: 10px;
	}
	td.num {
		padding-right: var(--num-pad);
	}
	thead th:nth-child(3),
	.group td:nth-child(3) {
		padding-right: calc(var(--num-pad) + var(--in-assign));
	}
	thead th:nth-child(4),
	.group td:nth-child(4) {
		padding-right: calc(var(--num-pad) + var(--in-activity));
	}
	thead th:nth-child(5),
	.group td:nth-child(5) {
		padding-right: calc(var(--num-pad) + var(--in-available));
	}
	tr.chosen td {
		background: var(--accent-soft);
	}
	/* A group's heading: space above it, a thin line under it, and its name larger and
	   darker than the categories it holds. */
	.group th,
	.group td {
		font-weight: 600;
		font-size: 0.88rem;
		color: var(--text-2);
		padding: 22px 12px 7px;
		border-bottom: 1px solid var(--line);
		text-align: left;
	}
	.group th {
		font-size: 1rem;
		font-weight: 700;
		color: var(--text);
	}
	.group td.num {
		font-weight: 600;
		text-align: right;
	}
	tbody:first-of-type .group th,
	tbody:first-of-type .group td {
		padding-top: 8px;
	}
	.group.chosen th,
	.group.chosen td {
		background: var(--accent-soft);
	}
	.name {
		overflow-wrap: anywhere;
	}
	.name-button {
		border: none;
		background: none;
		padding: 0;
		font: inherit;
		font-weight: inherit;
		text-align: left;
		cursor: pointer;
	}
	.name-button:hover {
		background: none;
		text-decoration: underline;
	}
	.sub {
		font-size: 0.78rem;
	}
	.sub.short {
		color: var(--warning);
	}
	.sub.neg {
		color: var(--negative);
	}
	/* More than the target needs: not a problem, so blue, never yellow or red. */
	.sub.extra {
		color: var(--extra);
	}
	.soon {
		font-weight: 600;
	}
	.bar {
		height: 4px;
		border-radius: 2px;
		background: var(--surface-2);
		margin: 4px 0 2px;
	}
	.bar i {
		display: block;
		height: 4px;
		border-radius: 2px;
		background: var(--text-2);
	}
	/* Funded is a softer green than the Available pill, so the bars don't shout. */
	.bar i.pos,
	.bar i.zero {
		background: color-mix(in srgb, var(--positive) 70%, var(--text-2));
	}
	.bar i.short {
		background: var(--warning);
	}
	.bar i.neg {
		background: var(--negative);
	}
	.row-icon {
		display: inline-block;
		flex: none;
		width: 26px;
		text-align: center;
		margin-right: 4px;
	}
	/* Icon and name on one line; a long name wraps under itself, not under the icon. */
	.title {
		display: flex;
		align-items: baseline;
	}
	/* Lines under a name start where the name does, after its icon. */
	.name .meta,
	.name > .sub {
		margin-left: 30px;
	}
	/* A small progress bar beside the target's words, on one line. */
	.meta {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		margin-top: 2px;
	}
	.meta .bar {
		flex: none;
		width: 64px;
		margin: 0;
	}
	.meta .sub {
		min-width: 0;
	}
	/* Kept to one line; the full sentence is in the tooltip and the side panel. */
	.sub.one-line {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	tr.cat {
		cursor: pointer;
	}
	tr.cat:hover td {
		background: var(--surface);
	}
	tr.cat.chosen:hover td {
		background: var(--accent-soft);
	}
	.group {
		cursor: pointer;
	}
	.assign {
		width: 100%;
		box-sizing: border-box;
		text-align: right;
		font-variant-numeric: tabular-nums;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		padding: 4px 6px;
	}
	.assign:hover,
	.assign:focus {
		border-color: var(--line);
		background: var(--bg);
	}
	.pill {
		font-variant-numeric: tabular-nums;
		border: none;
		border-radius: 999px;
		padding: 2px 10px;
		background: var(--surface-2);
		color: var(--text-2);
	}
	.pill.pos {
		background: var(--positive-soft);
		color: var(--positive);
	}
	.pill.neg {
		background: var(--negative-soft);
		color: var(--negative);
	}
	.pill.short {
		background: var(--warning-soft);
		color: var(--warning);
	}
	.pill.empty {
		background: none;
		opacity: 0.45;
	}
	.act-btn {
		border: none;
		background: none;
		padding: 2px 4px;
		border-radius: 4px;
		font: inherit;
		color: var(--text-2);
		font-variant-numeric: tabular-nums;
		cursor: pointer;
	}
	.act-btn:hover,
	.act-btn[aria-expanded='true'] {
		background: var(--surface-2);
		color: var(--text);
		text-decoration: underline;
	}
	.activity-row td {
		background: var(--bg);
		padding: 8px 16px 8px 46px;
	}
	.mover td {
		background: var(--bg);
	}
	.mover form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		justify-content: flex-end;
	}
	.mover .amount {
		width: 100px;
		text-align: right;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		padding: 5px 8px;
	}
	.mover select,
	.below input {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		padding: 5px 8px;
	}
	.mover .picker {
		width: 240px;
	}
	.below {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: flex-start;
		gap: 16px;
		margin-top: 14px;
	}
	.below form {
		display: flex;
		gap: 8px;
	}
	.below summary {
		cursor: pointer;
		color: var(--text-2);
	}
	.hidden-list {
		list-style: none;
		padding: 0;
		margin: 8px 0 0;
		min-width: 280px;
	}
	.hidden-list li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		padding: 4px 0;
	}

	/* The side panel (its parts are separate components). */
	.panel {
		position: sticky;
		top: 16px;
		max-height: calc(100vh - 32px);
		overflow-y: auto;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 4px 16px 16px;
		font-size: 0.92rem;
	}
	.panel :global(.panel-head) {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		position: sticky;
		top: 0;
		background: var(--surface);
		padding: 12px 0 8px;
		z-index: 1;
	}
	.panel :global(h2) {
		margin: 0;
		font-size: 1.15rem;
	}
	.panel :global(h3) {
		margin: 0 0 8px;
		/* Sentence case, like the rest of the app. */
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-2);
	}
	.panel :global(section) {
		border-top: 1px solid var(--line);
		padding: 12px 0;
	}
	.panel :global(.line) {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		padding: 2px 0;
	}
	.panel :global(.line > span:first-child) {
		color: var(--text-2);
	}
	.panel :global(.line.big) {
		font-weight: 600;
		padding-bottom: 6px;
	}
	.panel :global(.line.big > span:first-child) {
		color: var(--text);
	}
	.panel :global(.close) {
		border: none;
		background: none;
		font-size: 1.4rem;
		line-height: 1;
		padding: 2px 8px;
		color: var(--text-2);
	}
	.panel :global(.stack) {
		display: grid;
		gap: 8px;
	}
	.panel :global(.stack label) {
		display: grid;
		grid-template-columns: 90px minmax(0, 1fr);
		align-items: center;
		gap: 8px;
	}
	.panel :global(.stack label > span) {
		font-size: 0.85rem;
		color: var(--text-2);
	}
	.panel :global(input:not([type='checkbox']):not(.emoji-picker input)),
	.panel :global(select) {
		width: 100%;
		box-sizing: border-box;
		font: inherit;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 5px 8px;
	}
	.panel :global(button:not(.emoji-picker button)) {
		font: inherit;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 12px;
		cursor: pointer;
	}
	.panel :global(button:not(.emoji-picker button):hover) {
		background: var(--surface-2);
	}
	.panel :global(.primary) {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--surface);
	}
	.panel :global(.danger) {
		color: var(--negative);
	}
	.panel :global(.pill) {
		border-radius: 999px;
		padding: 2px 10px;
		background: var(--surface-2);
		color: var(--text-2);
	}
	.panel :global(.pill.pos) {
		background: var(--positive-soft);
		color: var(--positive);
	}
	.panel :global(.pill.neg) {
		background: var(--negative-soft);
		color: var(--negative);
	}
	.panel :global(.pill.short) {
		background: var(--warning-soft);
		color: var(--warning);
	}

	@media (max-width: 1450px) {
		.layout {
			grid-template-columns: minmax(0, 1fr);
		}
		/* With nothing chosen, the month summary sits under the list. Choosing something
		   slides the panel in from the right, with × to go back. */
		.panel {
			position: static;
			max-height: none;
		}
		.panel.open {
			position: fixed;
			top: 0;
			right: 0;
			bottom: 0;
			width: min(460px, 100vw);
			box-sizing: border-box;
			z-index: 30;
			border-radius: 0;
			border-width: 0 0 0 1px;
			box-shadow: -8px 0 24px rgb(0 0 0 / 0.15);
		}
	}
	@media (max-width: 760px) {
		.head {
			top: var(--pin-top);
			margin-top: -20px;
			padding: 8px 0;
			gap: 8px;
			flex-wrap: nowrap;
		}
		.months {
			gap: 6px;
			min-width: 0;
		}
		.step {
			width: 30px;
			height: 30px;
		}
		/* No room on a phone; the arrows get back to this month. */
		.today {
			display: none;
		}
		.rta {
			padding: 4px 10px;
			flex: none;
		}
		.rta strong {
			font-size: 1.05rem;
		}
		.rta span {
			font-size: 0.7rem;
		}
		.act {
			display: none;
		}
		/* The name needs every pixel a phone can give it. */
		col.tick {
			width: 28px;
		}
		col.w {
			width: 88px;
		}
		.row-icon {
			width: 20px;
			margin-right: 4px;
		}
		.name .meta,
		.name > .sub {
			margin-left: 24px;
		}
		td.name {
			padding-right: 4px;
		}
		td,
		thead th,
		.group th,
		.group td {
			padding-left: 8px;
			padding-right: 8px;
		}
		td.tick {
			padding-left: 8px;
		}
		table {
			--num-pad: 4px;
			--in-assign: 3px;
			--in-available: 7px;
		}
		td.num {
			padding-left: 2px;
		}
		.assign {
			padding: 4px 2px;
		}
		/* No room beside the bar on a phone: the words go under it. */
		.meta {
			flex-wrap: wrap;
			gap: 3px 8px;
			margin-top: 4px;
		}
		.meta .sub {
			flex-basis: 100%;
		}
		.pill {
			padding: 2px 7px;
		}
		.switcher h1 {
			min-width: 0;
			font-size: 1.05rem;
			white-space: nowrap;
		}
	}
</style>
