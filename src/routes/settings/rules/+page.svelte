<script lang="ts">
	import { enhance } from '$app/forms';
	import CategoryPicker from '#lib/components/CategoryPicker.svelte';
	import { keepPage, type FormState } from '#lib/forms.ts';
	import type { PayeeRule } from '#lib/server/inbox/rules.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	interface Draft {
		id: number | null;
		payee: string;
		match: string;
		categoryId: number | null;
		/** Tag names, comma separated. */
		tags: string;
	}
	/** The rule being added or changed, if any. */
	let draft: Draft | null = $state(null);

	const ui: FormState = $state({ busy: false, problem: null });
	const keep = keepPage(ui, (action, ok) => {
		if (ok && action.searchParams.has('/save')) draft = null;
	});

	function edit(r: PayeeRule) {
		draft = {
			id: r.id,
			payee: r.payee,
			match: r.match,
			categoryId: r.categoryId,
			tags: r.tags.map((t) => t.name).join(', ')
		};
	}
	function add() {
		draft = { id: null, payee: '', match: '', categoryId: null, tags: '' };
	}
	const filledWords = (n: number) =>
		n === 0
			? 'Nothing waiting in the Inbox matched.'
			: `${n} waiting in the Inbox ${n === 1 ? 'was' : 'were'} filled in.`;
</script>

<svelte:head><title>Payee rules · Settings · Tanuki</title></svelte:head>

<p class="crumb"><a href="/settings">Settings</a> /</p>
<h1>Payee rules</h1>
<p class="intro">
	Tanuki learns each payee's usual category from you. A rule pins it: downloads from that payee
	always get this category (and are ready to approve), whatever was learned. A rule can also add
	tags to them. Bank text, if you add it, is how Tanuki recognises the payee in a download (any part
	of it, any case). Transactions you've already approved aren't changed.
</p>

{#if ui.problem}<p class="error" role="alert">{ui.problem}</p>{/if}
{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}
{#if form && 'filled' in form && typeof form.filled === 'number'}
	<p class="ok" role="status">
		{'saved' in form && form.saved ? `Rule for ${form.saved} saved. ` : ''}{filledWords(
			form.filled
		)}
	</p>
{/if}

{#snippet editor(d: Draft)}
	<form method="POST" action="?/save" use:enhance={keep} class="editor">
		{#if d.id}<input type="hidden" name="id" value={d.id} />{/if}
		<label
			><span>Payee</span><input
				name="payee"
				bind:value={d.payee}
				required
				autocomplete="off"
			/></label
		>
		<label
			><span>Bank text contains (optional)</span><input
				name="match"
				bind:value={d.match}
				placeholder="e.g. amzn mktp"
				autocomplete="off"
			/></label
		>
		<div class="cat">
			<span>Category</span>
			<CategoryPicker groups={data.categories} bind:value={d.categoryId} name="category" />
		</div>
		<label
			><span>Tags (optional, separated by commas)</span><input
				name="tags"
				bind:value={d.tags}
				placeholder="e.g. side business"
				autocomplete="off"
			/></label
		>
		{#if data.allTags.length}
			<p class="tag-hint muted">
				Your tags: {data.allTags.map((t) => t.name).join(', ')}
			</p>
		{/if}
		<label class="check"
			><input type="checkbox" name="inbox" value="1" checked /> Also fill in ones waiting in the Inbox</label
		>
		<div class="buttons">
			<button class="primary" disabled={ui.busy}>{d.id ? 'Save' : 'Add rule'}</button>
			<button type="button" onclick={() => (draft = null)}>Cancel</button>
			{#if d.id}
				<button class="link danger" formaction="?/delete" formnovalidate disabled={ui.busy}
					>Delete rule</button
				>
			{/if}
		</div>
	</form>
{/snippet}

<section class="card">
	<div class="head">
		<h2>{data.rules.length} {data.rules.length === 1 ? 'rule' : 'rules'}</h2>
		{#if !draft || draft.id !== null}
			<button type="button" class="link" onclick={add}>Add a rule</button>
		{/if}
	</div>
	{#if draft && draft.id === null}{@render editor(draft)}{/if}
	{#if data.rules.length}
		<ul>
			{#each data.rules as r (r.id)}
				<li>
					{#if draft && draft.id === r.id}
						{@render editor(draft)}
					{:else}
						<button type="button" class="row" onclick={() => edit(r)} title="Change">
							<span class="payee">{r.payee}</span>
							<span class="match muted">{r.match ? `bank text “${r.match}”` : 'by name'}</span>
							<span class="category"
								>{r.categoryName ??
									(r.tags.length ? 'tags only' : 'name only')}{#each r.tags as t (t.id)}<span
										class="chip">#{t.name}</span
									>{/each}</span
							>
						</button>
					{/if}
				</li>
			{/each}
		</ul>
	{:else if !draft}
		<p class="muted">
			No rules yet. Add one here, or from a transaction: open its details and choose “Always use a
			category for…”.
		</p>
	{/if}
</section>

<style>
	.crumb {
		margin: 0 0 4px;
		font-size: 0.9rem;
	}
	h1 {
		margin-bottom: 8px;
	}
	.intro {
		max-width: 70ch;
		color: var(--text-2);
		font-size: 0.92rem;
		margin: 0 0 16px;
	}
	.ok {
		color: var(--positive);
		font-size: 0.92rem;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 14px 16px;
		max-width: 860px;
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 8px;
	}
	h2 {
		font-size: 1.05rem;
		margin: 0;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li {
		border-top: 1px solid var(--line);
	}
	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 12em);
		gap: 10px;
		width: 100%;
		border: none;
		background: none;
		padding: 8px 4px;
		text-align: left;
		font: inherit;
		color: var(--text);
		cursor: pointer;
		border-radius: 6px;
	}
	.row:hover {
		background: var(--surface-2);
	}
	.payee {
		font-weight: 600;
	}
	.match {
		font-size: 0.88rem;
	}
	.category {
		text-align: right;
	}
	.editor {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr));
		gap: 10px 12px;
		align-items: end;
		padding: 10px 0;
	}
	.editor label,
	.editor .cat {
		display: grid;
		gap: 3px;
		font-size: 0.85rem;
	}
	.editor label > span,
	.editor .cat > span {
		color: var(--text-2);
	}
	.editor .check {
		display: flex;
		align-items: center;
		gap: 6px;
		grid-column: 1 / -1;
	}
	.buttons {
		grid-column: 1 / -1;
		display: flex;
		gap: 8px;
		align-items: center;
	}
	input,
	button {
		font: inherit;
		color: var(--text);
	}
	input:not([type='checkbox']) {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		padding: 5px 8px;
		min-width: 0;
	}
	.buttons button {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 5px 12px;
		cursor: pointer;
	}
	.buttons .primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--surface);
	}
	.link,
	.buttons .link {
		border: none;
		background: none;
		padding: 3px 8px;
		border-radius: 6px;
		color: var(--accent);
		font-size: 0.88rem;
		font-weight: 500;
		cursor: pointer;
	}
	.link:hover {
		background: var(--accent-soft);
	}
	.link.danger {
		color: var(--negative);
		margin-left: auto;
	}
	@media (max-width: 600px) {
		.row {
			grid-template-columns: 1fr auto;
		}
		.match {
			grid-column: 1;
			grid-row: 2;
		}
		.category {
			grid-row: 1 / span 2;
			grid-column: 2;
			align-self: center;
		}
	}
	.chip {
		font-size: 0.75rem;
		color: var(--accent);
		background: var(--surface-2);
		border-radius: 999px;
		padding: 0 8px;
		margin-left: 6px;
	}
	.tag-hint {
		font-size: 0.8rem;
		margin: -4px 0 0;
	}
</style>
