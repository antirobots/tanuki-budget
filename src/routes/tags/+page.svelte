<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatMoney } from '#lib/money.ts';
	import { shortDate } from '#lib/format.ts';
	import { keepPage, type FormState } from '#lib/forms.ts';
	import TxnList from '../insights/TxnList.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const ui: FormState = $state({ busy: false, problem: null });
	/** The tag being renamed, merged or deleted. */
	let managing: number | null = $state(null);
	const keep = keepPage(ui, (action, ok) => {
		if (ok) managing = null;
	});

	const rows = $derived([
		...data.totals,
		...data.unused.map((t) => ({
			...t,
			in: 0,
			out: 0,
			net: 0,
			count: 0,
			first: null as string | null,
			last: null as string | null
		}))
	]);
	const when = (r: { first: string | null; last: string | null }) =>
		!r.first
			? ''
			: r.first === r.last
				? shortDate(r.first, data.today)
				: `${shortDate(r.first, data.today)} – ${shortDate(r.last!, data.today)}`;
	const sure = (name: string) => (e: Event) => {
		if (!confirm(`Delete the tag ${name}? It comes off its transactions; they stay.`))
			e.preventDefault();
	};
</script>

<svelte:head><title>Tags · Tanuki</title></svelte:head>

<h1>Tags</h1>

{#if ui.problem}<p class="error" role="alert">{ui.problem}</p>{/if}
{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}

{#if !rows.length}
	<div class="card">
		<p>
			No tags yet. Add one from a transaction's details, or choose “Tag several…” on an account
			page.
		</p>
	</div>
{:else}
	<div class="card">
		<table>
			<thead>
				<tr>
					<th>Tag</th>
					<th class="num">In</th>
					<th class="num">Out</th>
					<th class="num">Net</th>
					<th class="num">Transactions</th>
					<th class="when">When</th>
					<th></th>
				</tr>
			</thead>
			<tbody>
				{#each rows as r (r.id)}
					<tr class:on={data.shown?.id === r.id}>
						<td><a href="?show={r.id}">#{r.name}</a></td>
						<td class="num">{r.in ? formatMoney(r.in) : ''}</td>
						<td class="num">{r.out ? formatMoney(r.out) : ''}</td>
						<td class="num" class:neg={r.net < 0}>{formatMoney(r.net)}</td>
						<td class="num">{r.count}</td>
						<td class="when muted">{when(r)}</td>
						<td class="manage">
							<button
								type="button"
								class="link small"
								onclick={() => (managing = managing === r.id ? null : r.id)}
								>{managing === r.id ? 'Close' : 'Change'}</button
							>
						</td>
					</tr>
					{#if managing === r.id}
						<tr class="editing">
							<td colspan="7">
								<form method="POST" use:enhance={keep}>
									<input type="hidden" name="id" value={r.id} />
									<span class="group">
										<input name="name" value={r.name} aria-label="New name" maxlength="40" />
										<button formaction="?/renameTag" disabled={ui.busy}>Rename</button>
									</span>
									{#if data.tags.length > 1}
										<span class="group">
											<select name="into" aria-label="Merge into">
												<option value="">Merge into…</option>
												{#each data.tags.filter((t) => t.id !== r.id) as t (t.id)}
													<option value={t.id}>#{t.name}</option>
												{/each}
											</select>
											<button formaction="?/mergeTag" disabled={ui.busy}>Merge</button>
										</span>
									{/if}
									<button
										class="link danger"
										formaction="?/deleteTag"
										disabled={ui.busy}
										onclick={sure(r.name)}>Delete tag</button
									>
								</form>
							</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>
		<p class="muted note">
			Your part, every account. Money in counts sales, income and refunds; transfers aren't counted.
		</p>
	</div>
{/if}

{#if data.shown && data.picked}
	<TxnList
		title="#{data.shown.name}"
		rows={data.picked}
		today={data.today}
		income
		closeHref="/tags"
	/>
{/if}

<style>
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 14px 16px;
		margin-bottom: 16px;
		overflow-x: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9rem;
	}
	th {
		text-align: left;
		font-weight: 600;
		color: var(--text-2);
		font-size: 0.8rem;
		padding: 4px 8px;
		border-bottom: 1px solid var(--line);
	}
	td {
		padding: 6px 8px;
		border-bottom: 1px solid var(--line);
		white-space: nowrap;
	}
	.num {
		text-align: right;
	}
	tr.on td {
		background: var(--surface-2);
	}
	.manage {
		text-align: right;
	}
	.editing form {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 16px;
		align-items: center;
	}
	.group {
		display: inline-flex;
		gap: 6px;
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
		padding: 4px 8px;
	}
	button:not(.link) {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface-2);
		padding: 4px 10px;
		cursor: pointer;
	}
	.link {
		background: none;
		border: none;
		color: var(--accent);
		cursor: pointer;
		padding: 0;
	}
	.danger {
		color: var(--danger, var(--warning));
	}
	.note {
		font-size: 0.85rem;
		margin: 10px 0 0;
	}
	.error {
		color: var(--danger, var(--warning));
	}
</style>
