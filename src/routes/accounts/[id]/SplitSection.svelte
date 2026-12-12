<script lang="ts">
	import { act } from '#lib/forms.ts';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { plainAmount, shortDate } from '#lib/format.ts';
	import { formatMoney } from '#lib/money.ts';
	import type { OpenPeriod, SplitSummary, Statement } from '#lib/server/split.ts';

	interface Props {
		balance: number;
		/** The part of the balance still pending. */
		pending: number;
		summary: SplitSummary;
		statements: Statement[];
		open: OpenPeriod | null;
		suggested: { date: string; amount: number } | null;
		today: string;
		submit: SubmitFunction;
		busy: boolean;
	}
	let {
		balance,
		pending,
		summary: s,
		statements,
		open,
		suggested,
		today,
		submit,
		busy
	}: Props = $props();

	const name = $derived(s.partnerName);
	const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
	const ordinal = (n: number) =>
		n === 31
			? 'last day'
			: n +
				(n % 10 === 1 && n !== 11
					? 'st'
					: n % 10 === 2 && n !== 12
						? 'nd'
						: n % 10 === 3 && n !== 13
							? 'rd'
							: 'th');

	/** How the partner stands on one statement. */
	function standing(st: Statement): { text: string; tone: 'ok' | 'due' } {
		const paid = st.partnerPaid.reduce((t, p) => t + p.amount, 0);
		if (st.partnerHalf <= 0) return { text: 'nothing to pay', tone: 'ok' };
		if (paid >= st.partnerHalf - 1)
			return { text: `paid ${shortDate(st.partnerPaid.at(-1)!.date, today)}`, tone: 'ok' };
		if (paid > 0)
			return { text: `paid ${formatMoney(paid)} of ${formatMoney(st.partnerHalf)}`, tone: 'due' };
		return { text: 'not paid yet', tone: 'due' };
	}

	let settling = $state(false);
	let adding = $state(false);
	let changing = $state(false);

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

<section class="split">
	<div class="cards">
		<div class="card">
			<span class="label">Card balance</span>
			<strong class="num big">{formatMoney(balance - pending)}</strong>
			{#if pending}
				<div class="line">
					<span>Pending</span><span class="num">{formatMoney(pending)}</span>
				</div>
				<div class="line total">
					<span>Total with pending</span><span class="num">{formatMoney(balance)}</span>
				</div>
			{/if}
			{#if s.owed !== null}
				<div class="line">
					<span>Your part</span><span class="num">{formatMoney(balance + s.owed)}</span>
				</div>
				<div class="line">
					<span>{name}'s part</span><span class="num">{formatMoney(-s.owed)}</span>
				</div>
			{/if}
		</div>
		<div class="card shared">
			{#if s.owed !== null}
				<span class="label">{s.owed >= 0 ? `${name} owes you` : `You owe ${name}`}</span>
				<strong class="num big">{formatMoney(Math.abs(s.owed))}</strong>
				{#if s.lastPayment}
					<div class="line">
						<span>Last payment</span>
						<span class="num"
							>{shortDate(s.lastPayment.date, today)} · {formatMoney(s.lastPayment.amount)}</span
						>
					</div>
				{/if}
				<button type="button" class="link" onclick={() => (settling = !settling)}
					>Settled some other way?</button
				>
			{:else if !statements.length}
				<span class="label">{name}'s balance</span>
				<p>
					Start by adding your latest statement: its date and New Balance, both on the first page.
				</p>
				<form method="POST" action={act('addStatement')} use:enhance={submit} class="inline">
					<label>Statement date <input type="date" name="date" required /></label>
					<label
						>New Balance
						<input
							class="amount"
							name="newBalance"
							inputmode="decimal"
							placeholder="0.00"
							required
						/>
					</label>
					<button class="primary" disabled={busy}>Add</button>
				</form>
			{:else}
				<span class="label">Start {name}'s balance</span>
				{#if suggested}
					<p>
						{name}'s half of the {shortDate(suggested.date, today)} statement is
						<strong>{formatMoney(suggested.amount)}</strong>. If earlier statements are settled,
						that's what {name} owed that day. Confirm it, or change it first.
					</p>
				{/if}
				<form method="POST" action={act('partnerStart')} use:enhance={submit} class="inline">
					<label
						>On <input type="date" name="date" value={suggested?.date ?? today} required /></label
					>
					<label
						>{name} owed
						<input
							class="amount"
							name="amount"
							inputmode="decimal"
							value={suggested ? plainAmount(suggested.amount) : ''}
							required
						/>
					</label>
					<button class="primary" disabled={busy}>Confirm</button>
				</form>
			{/if}
		</div>
	</div>

	{#if settling}
		<form
			method="POST"
			action={act('settleUp')}
			use:enhance={closing(() => (settling = false))}
			class="card inline"
		>
			<span>{name} paid you</span>
			<input
				class="amount"
				name="amount"
				inputmode="decimal"
				placeholder="0.00"
				required
				aria-label="Amount"
			/>
			<label>on <input type="date" name="date" value={today} required /></label>
			<input name="note" placeholder="How (e-Transfer, cash…)" aria-label="Note" />
			<button class="primary" disabled={busy}>Record</button>
			<button type="button" onclick={() => (settling = false)}>Cancel</button>
		</form>
	{/if}

	{#if statements.length}
		<div class="card">
			<div class="head">
				<h2>Statements</h2>
				<button type="button" class="link" onclick={() => (adding = !adding)}
					>Add a statement</button
				>
				<button type="button" class="link" onclick={() => (changing = !changing)}>Settings</button>
			</div>
			{#if adding}
				<form
					method="POST"
					action={act('addStatement')}
					use:enhance={closing(() => (adding = false))}
					class="inline add"
				>
					<label
						>Statement date
						<input type="date" name="date" value={open?.expected ?? today} required />
					</label>
					<label
						>New Balance
						<input
							class="amount"
							name="newBalance"
							inputmode="decimal"
							placeholder="0.00"
							required
						/>
					</label>
					<button class="primary" disabled={busy}>Add</button>
					<button type="button" onclick={() => (adding = false)}>Cancel</button>
				</form>
			{/if}
			{#if changing}
				<form method="POST" action={act('statementDay')} use:enhance={submit} class="inline add">
					<label
						>Statements usually arrive around
						<select name="day" value={s.statementDay ? String(s.statementDay) : ''}>
							<option value="">choose a day</option>
							{#each DAYS as d (d)}<option value={String(d)}>the {ordinal(d)}</option>{/each}
						</select>
					</label>
					<button disabled={busy}>Save</button>
				</form>
				{#if s.start}
					<form method="POST" action={act('partnerStart')} use:enhance={submit} class="inline add">
						<span class="muted">{name}'s balance starts</span>
						<input type="date" name="date" value={s.start.date} required aria-label="Date" />
						<input
							class="amount"
							name="amount"
							inputmode="decimal"
							value={plainAmount(s.start.amount)}
							required
							aria-label="Amount owed then"
						/>
						<button disabled={busy}>Save</button>
					</form>
				{/if}
			{/if}
			<div class="table-wrap">
				<table>
					<thead>
						<tr>
							<th>Statement</th>
							<th class="num">New Balance</th>
							<th class="num">Your half</th>
							<th class="num">{name}'s half</th>
							<th class="num">{name}</th>
							<th class="x"><span class="sr-only">Remove</span></th>
						</tr>
					</thead>
					<tbody>
						{#if open}
							<tr class="open">
								<td>
									Since {shortDate(open.from, today)}
									<span class="muted"
										>{open.expected
											? `· next about ${shortDate(open.expected, today)}`
											: '· not yet on a statement'}</span
									>
								</td>
								<td class="num muted">{formatMoney(-open.charges)} so far</td>
								<td class="num muted">{formatMoney(-(open.charges - open.partnerShare))}</td>
								<td class="num muted">{formatMoney(-open.partnerShare)}</td>
								<td class="num"><span class="chip open">open</span></td>
								<td></td>
							</tr>
						{/if}
						{#each statements as st (st.to)}
							{@const how = standing(st)}
							<tr>
								<td>
									{st.from ? `${shortDate(st.from, today)} – ` : 'To '}{shortDate(st.to, today)}
								</td>
								<td class="num">{formatMoney(st.newBalance)}</td>
								<td class="num">{formatMoney(st.yourHalf)}</td>
								<td class="num">{formatMoney(st.partnerHalf)}</td>
								<td class="num"><span class="chip {how.tone}">{how.text}</span></td>
								<td class="x">
									<form method="POST" action={act('removeStatement')} use:enhance={submit}>
										<input type="hidden" name="date" value={st.to} />
										<button
											class="remove"
											title="Remove this statement"
											aria-label="Remove this statement">×</button
										>
									</form>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
	{/if}

	{#if s.settleUps.length}
		<p class="muted small">
			Settled other ways:
			{#each s.settleUps as u, i (i)}{i ? ', ' : ''}{formatMoney(u.amount)} on {shortDate(
					u.date,
					today
				)}{u.note ? ` (${u.note})` : ''}{/each}
		</p>
	{/if}
</section>

<style>
	.split {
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
	/* The two parts below add up to this. */
	.line.total {
		color: var(--text);
		border-bottom: 1px solid var(--line);
		padding-bottom: 4px;
		margin-bottom: 4px;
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
	.inline {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	label {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 0.9rem;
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
		align-items: baseline;
		gap: 10px;
		margin-bottom: 8px;
	}
	.head h2 {
		font-size: 1.05rem;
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
		padding: 7px 8px;
		border-bottom: 1px solid var(--line);
	}
	tbody tr:last-child td {
		border-bottom: none;
	}
	.chip {
		display: inline-block;
		padding: 1px 9px;
		border-radius: 999px;
		font-size: 0.8rem;
		white-space: nowrap;
	}
	.chip.ok {
		background: var(--positive-soft);
		color: var(--positive);
	}
	.chip.due {
		background: var(--warning-soft);
		color: var(--warning);
	}
	.add {
		margin-bottom: 10px;
	}
	tr.open td {
		background: var(--surface-2);
	}
	th.x,
	td.x {
		width: 32px;
		text-align: center;
	}
	.remove {
		border: none;
		background: none;
		padding: 0 6px;
		color: var(--text-2);
		font-size: 1.1rem;
		line-height: 1;
	}
	.remove:hover {
		color: var(--negative);
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
	.chip.open {
		background: var(--surface-2);
		color: var(--text-2);
	}
</style>
