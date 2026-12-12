<script module lang="ts">
	/** Column names over a list of rows, pinned while it scrolls (Inbox, account pages). */
	export { listHead };
</script>

<script lang="ts">
	import { act } from '#lib/forms.ts';
	/**
	 * One transaction with everything you can do to it (DESIGN.md D6): payee, category or a
	 * split over several, the partner's share, transfers, duplicates and approving. Used by
	 * the Inbox and by account pages, which post to the same actions (rowActions).
	 */
	import { enhance, type SubmitFunction } from '$app/forms';
	import { tick } from 'svelte';
	import CategoryPicker, { type PickerGroup } from '#lib/components/CategoryPicker.svelte';
	import { formatMoney, parseMoney } from '#lib/money.ts';
	import { shortDate } from '#lib/format.ts';
	import type { InboxRow } from '#lib/server/inbox/queries.ts';
	import type { Tag } from '#lib/server/tags.ts';
	import { FLAG_REPEATS } from '#lib/subscriptionRepeats.ts';

	interface Props {
		r: InboxRow;
		categories: PickerGroup[];
		/** Open accounts, for "It's a transfer". */
		accounts: { id: number; name: string; onBudget: boolean }[];
		today: string;
		submit: SubmitFunction;
		busy: boolean;
		/** Show which account it's in (the Inbox mixes accounts). */
		showAccount?: boolean;
		/** The account's balance after it (account pages). */
		balance?: number | null;
		/** "Make it repeat…" (account pages): start a scheduled transaction from this one. */
		onrepeat?: (r: InboxRow) => void;
		/** Point this one out (opened from search). */
		found?: boolean;
		/** Every tag, offered when adding one. */
		allTags?: Tag[];
		/** Ticking rows to tag many at once (account pages): this row's tick box. */
		selectable?: boolean;
		selected?: boolean;
		onselect?: (id: number, on: boolean) => void;
	}
	let {
		r,
		categories,
		accounts,
		today,
		submit,
		busy,
		showAccount = false,
		balance = null,
		onrepeat,
		found = false,
		allTags = [],
		selectable = false,
		selected = false,
		onselect
	}: Props = $props();

	let formEl: HTMLFormElement | undefined = $state();

	const KIND_LABEL: Record<string, string> = {
		opening: 'Starting balance',
		adjustment: 'Balance adjustment'
	};
	/** Rows with nothing to choose: shown as they are. */
	const fixed = $derived(KIND_LABEL[r.kind] ?? null);

	const label = $derived.by(() => {
		if (r.kind === 'transfer') return `Transfer · ${r.transferAccount ?? ''}`;
		if (r.kind === 'partner_payment') return `${r.partnerName}'s payment`;
		if (r.kind === 'partner_contribution') return `${r.partnerName}'s contribution`;
		if (!r.onBudget) return 'Tracking account';
		return null;
	});

	const categoryName = $derived(
		new Map(categories.flatMap((g) => g.categories).map((c) => [c.id, c.name]))
	);

	/** Budget money not yet in a category can't be approved: it wouldn't be in the budget. */
	const needsCategory = $derived(
		r.onBudget &&
			(r.lines.some((l) => l.categoryId === null) || (r.kind === 'regular' && r.lineCount === 0))
	);

	const shareLabel = $derived(
		r.shared
			? `Yours ${formatMoney(r.amount - r.partnerShare)} · ${r.shared.partnerName} ${formatMoney(r.partnerShare)}`
			: ''
	);

	/** What the bank called it, the memo and the partner's share: shown when the row is opened. */
	const bankSays = $derived(r.bankPayee && r.bankPayee !== r.payee ? r.bankPayee : null);
	const canRepeat = $derived(!!onrepeat && r.kind === 'regular');
	/** "Always use…": a payee rule for spending or income in the budget. */
	const canRule = $derived(r.kind === 'regular' && r.onBudget && !!r.payee);
	/** Tags go on anything but starting balances and balance adjustments. */
	const canTag = $derived(!KIND_LABEL[r.kind]);
	/** A charge with a payee can be marked as a subscription (DESIGN.md "Subscriptions by hand"). */
	const canSub = $derived(r.kind === 'regular' && r.amount < 0 && !!r.payee.trim());

	let approveEl: HTMLButtonElement | undefined = $state();
	/**
	 * Keep a memo as soon as you leave its box, approved or not. Not when you're going to the
	 * approve button: approving saves it, and saving first would swallow that click.
	 */
	function memoLeft(e: FocusEvent & { currentTarget: HTMLInputElement }) {
		if (e.relatedTarget === approveEl) return;
		if (e.currentTarget.value.trim() !== r.memo) save();
	}
	/** Enter in the memo box saves it (not approve the row). */
	function memoKey(e: KeyboardEvent) {
		if (e.key !== 'Enter') return;
		e.preventDefault();
		save();
	}

	/** The tag being typed in the details. */
	let tagDraft = $state('');
	const tagChoices = $derived(allTags.filter((t) => !r.tags.some((x) => x.id === t.id)));
	/** Enter in the tag box adds the tag (not approve the row). */
	function tagKey(e: KeyboardEvent) {
		if (e.key !== 'Enter') return;
		e.preventDefault();
		if (tagDraft.trim()) formEl?.querySelector<HTMLButtonElement>('button.add-tag')?.click();
	}

	/** The payee rule being made from this row, if open. */
	let rule: { payee: string; match: string; categoryId: number | null } | null = $state(null);
	/** A short, stable part of the bank's text to match ("AMZN Mktp CA*59…" → "amzn mktp"). */
	function bankWords(raw: string | null): string {
		if (!raw) return '';
		let text = raw;
		const star = text.indexOf('*');
		if (star >= 0) text = star <= 3 ? text.slice(star + 1) : text.slice(0, star);
		return text
			.split(/\s+/)
			.filter((w) => w && !/\d/.test(w))
			.slice(0, 2)
			.join(' ')
			.toLowerCase();
	}
	function startRule() {
		rule = {
			payee: r.payee,
			match: bankSays ? bankWords(r.bankPayee) : '',
			categoryId: r.lines.length === 1 ? r.lines[0].categoryId : null
		};
	}
	/** Enter in the rule's boxes saves the rule (not the row). */
	function ruleKey(e: KeyboardEvent) {
		if (e.key !== 'Enter') return;
		e.preventDefault();
		formEl?.querySelector<HTMLButtonElement>('button.save-rule')?.click();
	}
	let showMore = $state(false);

	/** Only a share that differs from the account's usual split gets a tag on the row. */
	const shareTag = $derived.by(() => {
		if (!r.shared || r.amount === 0) return null;
		const usual = Math.round((r.amount * r.shared.defaultPct) / 100);
		if (Math.abs(r.partnerShare - usual) <= 1) return null;
		if (r.partnerShare === 0) return 'all yours';
		if (r.partnerShare === r.amount) return `all ${r.shared.partnerName}'s`;
		return `${Math.round((r.partnerShare / r.amount) * 100)}% ${r.shared.partnerName}'s`;
	});

	/** Save a change straight away (without approving). */
	async function save() {
		await tick();
		formEl?.requestSubmit(formEl.querySelector('.edit') as HTMLButtonElement);
	}

	/** A saved split or transfer closes its editor. */
	const closing: SubmitFunction = (input) => {
		const after = submit(input);
		const action = input.action.searchParams;
		return async (opts) => {
			if (typeof after === 'function') await after(opts);
			if (opts.result.type !== 'success') return;
			if (action.has('/lines')) splitting = null;
			if (action.has('/transfer')) transferring = null;
			if (action.has('/save')) rule = null;
			if (action.has('/tagAdd')) tagDraft = '';
		};
	};

	// Splitting one transaction over several categories.

	interface DraftLine {
		categoryId: number | null;
		/** As typed, without a sign: "40" or "12.50". */
		amount: string;
	}
	let splitting: DraftLine[] | null = $state(null);

	/** The "transfer to or from an account" panel, when open: the account picked. */
	let transferring: string | null = $state(null);
	const startTransfer = () => (transferring = '');

	/** Your part of the transaction, without sign: what the parts must add up to. */
	const yours = () => Math.abs(r.amount - r.partnerShare);
	const plain = (cents: number) => (Math.abs(cents) / 100).toFixed(2);
	const cents = (text: string): number | null => {
		try {
			return parseMoney(text);
		} catch {
			return null;
		}
	};

	function startSplit() {
		splitting =
			r.lines.length > 1
				? r.lines.map((l) => ({ categoryId: l.categoryId, amount: plain(l.amount) }))
				: [
						{ categoryId: r.categoryId, amount: plain(yours()) },
						{ categoryId: null, amount: '' }
					];
	}

	/** Typing in a later part takes the money from the first, so the parts keep adding up. */
	function lineTyped(i: number) {
		if (!splitting || i === 0) return;
		const others = splitting.slice(1).reduce((s, l) => s + (cents(l.amount) ?? 0), 0);
		const first = yours() - others;
		if (first >= 0) splitting[0].amount = plain(first);
	}

	/** What's still to be given a category (negative: too much), or null if an amount is bad. */
	function leftOver(): number | null {
		let total = 0;
		for (const l of splitting ?? []) {
			const c = cents(l.amount);
			if (c === null || c < 0) return null;
			total += c;
		}
		return yours() - total;
	}

	const splitReady = () =>
		leftOver() === 0 &&
		!!splitting?.every((l) => l.categoryId !== null || (cents(l.amount) ?? 0) === 0);
</script>

{#snippet listHead(withBalance: boolean)}
	<div class="row list-head" class:with-balance={withBalance}>
		<span class="date">Date</span>
		<span class="who">Payee</span>
		<span class="cat">Category</span>
		<span class="num amount">Amount</span>
		{#if withBalance}<span class="num balance">Balance</span>{/if}
		<span class="tick-slot"></span>
	</div>
{/snippet}

<form
	bind:this={formEl}
	id="t{r.id}"
	class="row"
	class:found
	class:ready={r.ready && !r.approved}
	class:with-balance={balance !== null}
	method="POST"
	action={act('approve')}
	use:enhance={closing}
>
	<input type="hidden" name="id" value={r.id} />
	<button class="edit" formaction={act('edit')} hidden aria-hidden="true" tabindex="-1"></button>
	<span class="date muted"
		>{#if selectable}<input
				type="checkbox"
				class="pick"
				checked={selected}
				aria-label="Tick {r.payee || 'this transaction'}"
				onchange={(e) => onselect?.(r.id, e.currentTarget.checked)}
			/>{/if}{shortDate(r.date, today)}</span
	>
	<div class="who">
		<div class="line">
			{#if r.kind === 'regular'}
				<input
					class="payee"
					name="payee"
					value={r.payee}
					aria-label="Payee"
					title={r.payee}
					onchange={() => r.approved && save()}
				/>
			{:else}
				<span class="payee-text">{r.payee}</span>
			{/if}
			{#if r.pending}<span class="tag">pending</span>{/if}
			{#if shareTag}
				<button
					type="button"
					class="tag shared"
					title={shareLabel}
					onclick={() => (showMore = !showMore)}>{shareTag}</button
				>
			{/if}
			{#each r.tags as t (t.id)}
				<button
					type="button"
					class="tag label"
					title="Tag: {t.name}"
					onclick={() => (showMore = true)}>#{t.name}</button
				>
			{/each}
			<button
				type="button"
				class="more"
				aria-expanded={showMore}
				aria-label={showMore ? 'Hide details' : 'Show details'}
				title={showMore ? 'Hide details' : 'Details'}
				onclick={() => (showMore = !showMore)}
			>
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
			</button>
		</div>
		{#if showAccount}<div class="sub muted">{r.accountName}</div>{/if}
		{#if r.duplicate}
			<div class="dup">
				Same as {r.duplicate.payee} on {shortDate(r.duplicate.date, today)}
				({formatMoney(r.duplicate.amount)})?
				<button formaction={act('duplicate')} name="same" value="yes">Yes, remove this one</button>
				<button formaction={act('duplicate')} name="same" value="no">No, keep both</button>
			</div>
		{/if}
	</div>
	<div class="cat">
		{#if fixed}
			<span class="kind">{fixed}</span>
		{:else if r.kind === 'transfer'}
			<span class="kind">{label}</span>
			{#if r.onBudget && r.lineCount > 0}
				<!-- Into a tracking account (a loan): spending, so it needs a category. -->
				<CategoryPicker
					groups={categories}
					value={r.categoryId}
					fallbackName={r.categoryName}
					name="category"
					onpick={save}
					quiet
				/>
			{/if}
			<button class="link small" formaction={act('untransfer')}>Not a transfer</button>
		{:else if label}
			<span class="kind">{label}</span>
			{#if transferring === null}
				<button type="button" class="link small" onclick={startTransfer}>It's a transfer…</button>
			{/if}
		{:else if splitting}
			<span class="kind">Splitting…</span>
		{:else if transferring !== null}
			<span class="kind">Transfer…</span>
		{:else if r.lineCount > 1}
			<button type="button" class="split-summary" onclick={startSplit}>
				<span class="split-title">Split · {r.lineCount} categories</span>
				{#each r.lines as l, i (i)}
					<span class="split-line">
						<span
							>{l.categoryId
								? (categoryName.get(l.categoryId) ?? l.categoryName)
								: 'Uncategorised'}</span
						>
						<span class="num">{formatMoney(l.amount)}</span>
					</span>
				{/each}
			</button>
		{:else}
			<CategoryPicker
				groups={categories}
				value={r.categoryId}
				fallbackName={r.categoryName}
				name="category"
				onpick={save}
				quiet
				extras={[
					{ label: 'Split into categories…', onclick: startSplit },
					{ label: 'Transfer to or from an account…', onclick: startTransfer }
				]}
			/>
		{/if}
	</div>
	<span class="num amount" class:neg={r.amount < 0}>{formatMoney(r.amount)}</span>
	{#if balance !== null}
		<span class="num balance muted">{formatMoney(balance)}</span>
	{/if}
	{#if r.reconciled}
		<span class="approved" title="Reconciled" aria-label="Reconciled"
			><svg viewBox="0 0 24 24" aria-hidden="true"
				><rect x="5" y="11" width="14" height="10" rx="2" /><path
					d="M8 11V7a4 4 0 0 1 8 0v4"
				/></svg
			></span
		>
	{:else if r.approved || fixed}
		<span class="approved" title="Approved" aria-label="Approved">✓</span>
	{:else}
		<button
			bind:this={approveEl}
			class="approve"
			aria-label="Approve"
			title={needsCategory ? 'Choose a category first' : r.ready ? 'Approve' : 'Approve as shown'}
			disabled={busy || needsCategory || !!splitting || transferring !== null}>✓</button
		>
	{/if}
	{#if showMore}
		<div class="details">
			<div class="group">
				{#if bankSays}
					<span class="dl">Bank says</span><span class="dv">“{bankSays}”</span>
				{/if}
				<label class="dl" for="memo-{r.id}">Memo</label>
				<div class="dv">
					<input
						id="memo-{r.id}"
						class="memo"
						name="memo"
						value={r.memo}
						placeholder="Add a memo"
						maxlength="200"
						onblur={memoLeft}
						onkeydown={memoKey}
					/>
				</div>
			</div>
			{#if canTag || r.shared}
				<div class="group">
					{#if canTag}
						<span class="dl">Tags</span>
						<div class="dv tags">
							{#each r.tags as t (t.id)}
								<span class="tag label"
									>#{t.name}<button
										class="untag"
										formaction={act('tagRemove')}
										name="tagId"
										value={t.id}
										disabled={busy}
										aria-label="Remove tag {t.name}"
										title="Remove">×</button
									></span
								>
							{/each}
							<input
								class="tag-input"
								name="tag"
								bind:value={tagDraft}
								list="tags-{r.id}"
								placeholder={r.tags.length ? 'Another tag' : 'Add a tag, e.g. trip'}
								aria-label="Add a tag"
								maxlength="40"
								onkeydown={tagKey}
							/>
							<datalist id="tags-{r.id}">
								{#each tagChoices as t (t.id)}<option value={t.name}></option>{/each}
							</datalist>
							<button
								class="small add-tag"
								formaction={act('tagAdd')}
								disabled={busy || !tagDraft.trim()}>Add tag</button
							>
						</div>
					{/if}
					{#if r.shared}
						<span class="dl">Share</span>
						<div class="dv share">
							<span class="share-now">{shareLabel}</span>
							<span class="share-set">
								<button formaction={act('split')} name="choice" value="default">
									{100 - r.shared.defaultPct}/{r.shared.defaultPct}
								</button>
								<button formaction={act('split')} name="choice" value="mine">All mine</button>
								<button formaction={act('split')} name="choice" value="theirs"
									>All {r.shared.partnerName}'s</button
								>
								<span class="custom">
									<input
										type="number"
										name="pct"
										min="0"
										max="100"
										placeholder="%"
										aria-label="{r.shared.partnerName}'s percent"
									/>
									<button formaction={act('split')} name="choice" value="custom">Set</button>
								</span>
							</span>
						</div>
					{/if}
				</div>
			{/if}
			{#if canSub || canRepeat || (canRule && !rule)}
				<div class="group">
					{#if canSub}
						<span class="dl">Subscription</span>
						<div class="dv">
							{#if r.subscription}
								<span class="subscribed"
									>Yes{r.subscription === 'flagged' ? ', added by you' : ', found by Tanuki'}</span
								>
								<button formaction={act('subscriptionUnmark')} disabled={busy}
									>{r.subscription === 'flagged' ? 'Unmark' : 'Not a subscription'}</button
								>
							{:else}
								<select name="subRepeat" aria-label="How often it repeats">
									{#each FLAG_REPEATS as o (o.value)}
										<option value={o.value} selected={o.value === '1:month'}>{o.label}</option>
									{/each}
								</select>
								<button formaction={act('subscriptionMark')} disabled={busy}
									>Mark as subscription</button
								>
							{/if}
						</div>
					{/if}
					{#if canRepeat || (canRule && !rule)}
						<span class="dl">Set up</span>
						<div class="dv">
							{#if canRepeat}
								<button type="button" onclick={() => onrepeat?.(r)}>Make it repeat…</button>
							{/if}
							{#if canRule && !rule}
								<button type="button" onclick={startRule}
									>Always use a category for {r.payee}…</button
								>
							{/if}
						</div>
					{/if}
				</div>
			{/if}
			{#if rule}
				<div class="rule">
					<strong>Payee rule</strong>
					<label
						><span class="muted">Payee</span><input
							name="rulePayee"
							bind:value={rule.payee}
							onkeydown={ruleKey}
						/></label
					>
					<label
						><span class="muted">Bank text contains (optional)</span><input
							name="ruleMatch"
							bind:value={rule.match}
							placeholder="e.g. amzn mktp"
							onkeydown={ruleKey}
						/></label
					>
					<div class="rule-cat">
						<span class="muted">Category</span>
						<CategoryPicker groups={categories} bind:value={rule.categoryId} name="ruleCategory" />
					</div>
					<label class="rule-inbox"
						><input type="checkbox" name="ruleInbox" value="1" checked /> Also fill in ones waiting in
						the Inbox</label
					>
					<span class="rule-buttons">
						<button class="primary save-rule" formaction="/settings/rules?/save" disabled={busy}
							>Save rule</button
						>
						<button type="button" onclick={() => (rule = null)}>Cancel</button>
					</span>
				</div>
			{/if}
		</div>
	{/if}
	{#if transferring !== null}
		<div class="transferer">
			<span>{r.amount < 0 ? 'Money went to' : 'Money came from'}</span>
			<select name="account" bind:value={transferring} aria-label="Account">
				<option value="">Choose account</option>
				{#each [true, false] as onBudget (onBudget)}
					<optgroup label={onBudget ? 'Budget accounts' : 'Tracking accounts'}>
						{#each accounts.filter((a) => a.onBudget === onBudget && a.id !== r.accountId) as a (a.id)}
							<option value={String(a.id)}>{a.name}</option>
						{/each}
					</optgroup>
				{/each}
			</select>
			<span class="muted hint"
				>If that account doesn't show it yet, Tanuki adds it there, and the account's next download
				is matched to it.</span
			>
			<span class="split-buttons">
				<button type="button" onclick={() => (transferring = null)}>Cancel</button>
				<button class="primary" formaction={act('transfer')} disabled={busy || !transferring}
					>Make it a transfer</button
				>
			</span>
		</div>
	{/if}
	{#if splitting}
		{@const left = leftOver()}
		<div class="splitter">
			{#each splitting as line, i (i)}
				<div class="split-row">
					<CategoryPicker
						groups={categories}
						bind:value={line.categoryId}
						name="line_category"
						label="Category for part {i + 1}"
					/>
					<input
						class="part"
						name="line_amount"
						inputmode="decimal"
						bind:value={line.amount}
						oninput={() => lineTyped(i)}
						placeholder="0.00"
						aria-label="Amount for part {i + 1}"
					/>
					<button
						type="button"
						class="remove"
						aria-label="Remove part {i + 1}"
						disabled={splitting.length < 2}
						onclick={() => splitting?.splice(i, 1)}>×</button
					>
				</div>
			{/each}
			<div class="split-foot">
				<button
					type="button"
					class="link"
					onclick={() => splitting?.push({ categoryId: null, amount: '' })}>Add a part</button
				>
				<span class="left" class:warn={left !== 0}>
					{#if left === null}Check the amounts
					{:else if left === 0}Adds up to {formatMoney(yours())}
					{:else if left > 0}{formatMoney(left)} still to give a category
					{:else}{formatMoney(-left)} too much{/if}
				</span>
				<span class="split-buttons">
					<button type="button" onclick={() => (splitting = null)}>Cancel</button>
					<button class="primary" formaction={act('lines')} disabled={busy || !splitReady()}
						>Save split</button
					>
				</span>
			</div>
		</div>
	{/if}
</form>

<style>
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
	.row:first-child {
		border-top: none;
	}
	.row.with-balance {
		grid-template-columns: 56px minmax(0, 1fr) 220px 100px 100px 36px;
	}
	.balance {
		padding-top: 5px;
		font-size: 0.9rem;
	}
	.approved {
		width: 32px;
		height: 32px;
		display: grid;
		place-items: center;
		color: var(--text-2);
		opacity: 0.5;
	}
	.approved svg {
		width: 15px;
		height: 15px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
	}
	.row.found {
		background: var(--accent-soft);
		box-shadow: inset 3px 0 0 var(--accent);
	}
	.row {
		display: grid;
		grid-template-columns: 56px minmax(0, 1fr) 220px 100px 36px;
		gap: 12px;
		align-items: start;
		padding: 6px 12px;
		border-top: 1px solid var(--line);
	}
	.date {
		padding-top: 6px;
		font-size: 0.9rem;
	}
	.payee {
		width: 100%;
		border: 1px solid transparent;
		background: transparent;
		border-radius: 4px;
		padding: 4px 6px;
		margin-left: -6px;
		/* A text box can't wrap: a long name ends in "…" (full name in the tooltip). */
		text-overflow: ellipsis;
	}
	.payee:hover,
	.payee:focus {
		border-color: var(--line);
		background: var(--bg);
	}
	.payee-text {
		display: block;
		padding: 4px 0;
	}
	.sub {
		font-size: 0.8rem;
		overflow-wrap: anywhere;
	}
	.line {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	.line .payee,
	.line .payee-text {
		flex: 1 1 auto;
		min-width: 0;
	}
	.tag {
		flex: none;
		font-size: 0.75rem;
		line-height: 1.5;
		color: var(--text-2);
		background: var(--surface-2);
		border: none;
		border-radius: 999px;
		padding: 0 8px;
	}
	.pick {
		margin: 0 6px 0 0;
		vertical-align: middle;
	}
	.tag.label {
		color: var(--accent);
		background: var(--accent-soft, var(--surface-2));
		cursor: pointer;
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.tags .tag.label {
		cursor: default;
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	.untag {
		border: none;
		background: none;
		color: inherit;
		padding: 0 0 0 2px;
		cursor: pointer;
		font-size: 0.9rem;
		line-height: 1;
	}
	.tag-input {
		width: 12rem;
	}
	.memo {
		flex: 1;
		min-width: 0;
	}
	.tag.shared {
		color: var(--shared);
		background: var(--shared-soft);
		cursor: pointer;
	}
	.more {
		flex: none;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		padding: 0;
		border: none;
		background: none;
		color: var(--text-2);
		border-radius: 6px;
	}
	.more svg {
		width: 16px;
		height: 16px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		transition: transform 0.15s;
	}
	.more[aria-expanded='true'] svg {
		transform: rotate(180deg);
	}
	/* The details sheet: a label column and a column of controls, in three quiet groups. */
	.details {
		grid-column: 2 / -1;
		display: grid;
		gap: 0;
		font-size: 0.85rem;
		overflow-wrap: anywhere;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 2px 12px;
	}
	.group {
		display: grid;
		grid-template-columns: 6.5rem minmax(0, 1fr);
		align-items: center;
		gap: 6px 12px;
		padding: 8px 0;
	}
	.group + .group,
	.group + .rule {
		border-top: 1px solid var(--line);
	}
	.dl {
		color: var(--text-2);
	}
	.dv {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	/* One size for every control in the sheet. */
	.details :is(button, select, input):not(.untag) {
		font-size: 0.8rem;
		line-height: 1.2;
		padding: 4px 10px;
	}
	.subscribed {
		color: var(--text);
		margin-right: 4px;
	}
	.share {
		justify-content: space-between;
		gap: 6px 16px;
	}
	.share-set {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.share-now {
		color: var(--shared);
	}
	.custom {
		display: inline-flex;
		gap: 6px;
	}
	.custom input {
		width: 4.5rem;
	}
	@media (max-width: 640px) {
		.group {
			grid-template-columns: minmax(0, 1fr);
			gap: 4px;
		}
		.group > .dl {
			margin-top: 4px;
		}
		.share {
			justify-content: flex-start;
		}
	}
	.rule {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(200px, 100%), 1fr));
		gap: 8px 12px;
		align-items: end;
		border-top: 1px solid var(--line);
		padding-top: 8px;
	}
	.rule strong,
	.rule-inbox,
	.rule-buttons {
		grid-column: 1 / -1;
	}
	.rule label,
	.rule-cat {
		display: grid;
		gap: 3px;
	}
	.rule-inbox {
		display: flex !important;
		align-items: center;
		gap: 6px;
	}
	.rule-buttons {
		display: flex;
		gap: 8px;
	}
	.dup {
		margin-top: 6px;
		font-size: 0.82rem;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	.dup button {
		padding: 2px 8px;
		font-size: 0.8rem;
	}
	.kind {
		display: block;
		padding: 5px 0;
		color: var(--text-2);
		font-size: 0.9rem;
	}
	.split-summary {
		display: flex;
		flex-direction: column;
		gap: 2px;
		width: 100%;
		text-align: left;
		font-size: 0.85rem;
		padding: 5px 8px;
	}
	.split-title {
		font-weight: 600;
	}
	.split-line {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		color: var(--text-2);
	}
	.small {
		display: block;
		font-size: 0.8rem;
		padding: 2px 0;
	}
	.transferer {
		grid-column: 2 / -1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 10px;
	}
	.transferer select {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		padding: 5px 6px;
	}
	.hint {
		flex: 1 1 220px;
		font-size: 0.8rem;
	}
	.splitter {
		grid-column: 2 / -1;
		display: flex;
		flex-direction: column;
		gap: 6px;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 10px;
	}
	.split-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 110px 32px;
		gap: 8px;
	}
	.part {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--surface);
		padding: 5px 8px;
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.remove {
		padding: 0;
	}
	.split-foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}
	.left {
		flex: 1;
		font-size: 0.85rem;
		color: var(--text-2);
	}
	.left.warn {
		color: var(--negative);
	}
	.split-buttons {
		display: flex;
		gap: 6px;
	}
	.amount {
		padding-top: 5px;
	}
	.approve {
		width: 32px;
		height: 32px;
		padding: 0;
	}
	.row.ready .approve {
		border-color: var(--accent);
		color: var(--accent);
	}

	/* The row's layout follows the space the page has beside the sidebar (main is a size
	   container), not the window: a narrow page gets slimmer columns, then the stacked
	   phone layout. */
	@container page (min-width: 720px) and (max-width: 880px) {
		.row {
			grid-template-columns: 56px minmax(0, 1fr) 180px 92px 36px;
			gap: 10px;
		}
		.row.with-balance {
			grid-template-columns: 56px minmax(0, 1fr) 180px 92px 92px 36px;
		}
	}

	/* The column names: the same grid as the rows, so everything lines up, pinned to the
	   top of the page (below the phone's top bar) while the list scrolls. */
	.list-head {
		position: sticky;
		/* --pin-extra: room for anything a page pins above it (an account's slim bar). */
		top: calc(var(--pin-top, 0px) + var(--pin-extra, 0px));
		z-index: 3;
		align-items: end;
		padding-top: 8px;
		padding-bottom: 6px;
		background: var(--surface);
		border-top: none;
		border-bottom: 1px solid var(--line);
		border-radius: var(--radius) var(--radius) 0 0;
		font-size: 0.82rem;
		font-weight: 500;
		color: var(--text-2);
	}
	.list-head > span {
		padding-top: 0;
		font-size: inherit;
	}
	.list-head + :global(form.row) {
		border-top: none;
	}

	@container page (max-width: 719px) {
		.row {
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas:
				'who amount'
				'cat approve'
				'date date'
				'more more'
				'split split';
		}
		.splitter,
		.transferer {
			grid-area: split;
		}
		.details {
			grid-area: more;
		}
		.who {
			grid-area: who;
		}
		.amount {
			grid-area: amount;
		}
		.cat {
			grid-area: cat;
		}
		.approve,
		.approved {
			grid-area: approve;
		}
		.row.with-balance {
			grid-template-columns: minmax(0, 1fr) auto;
		}
		.balance {
			display: none;
		}
		.date {
			grid-area: date;
			padding-top: 0;
		}
		/* Stacked rows: only Payee and Amount still line up with a column. */
		.list-head {
			grid-template-areas: 'who amount';
		}
		.list-head .date,
		.list-head .cat,
		.list-head .balance,
		.list-head .tick-slot {
			display: none;
		}
	}
</style>
