<script lang="ts">
	import type { Snippet } from 'svelte';
	import { formatMoney } from '#lib/money.ts';
	import { shortDate, todayIso } from '#lib/format.ts';
	import type { ImportFileSummary } from '#lib/server/inbox/queries.ts';

	let {
		files,
		dated = false,
		children
	}: { files: ImportFileSummary[]; dated?: boolean; children?: Snippet } = $props();

	/** "Last import, Dec 7": the day the newest file came in, in this device's time. */
	const when = $derived.by(() => {
		const latest = files
			.map((f) => f.uploadedAt)
			.sort()
			.at(-1);
		return latest ? shortDate(todayIso(new Date(latest)), todayIso()) : null;
	});
</script>

<div class="results">
	{#if dated && when}<span class="muted when">Last import, {when}:</span>{/if}
	{#each files as f (f.id)}
		{#if f.status === 'failed'}
			<span class="chip warn">{f.filename}: {f.error ?? "couldn't read it"}</span>
		{:else if f.status === 'imported'}
			<span
				class="chip"
				class:ok={f.balance?.ok}
				class:warn={f.balance && !f.balance.ok}
				title="{f.added} new, {f.matched} already known, {f.skipped} already imported"
			>
				{f.accountName}: {f.added} new
				{#if f.balance?.ok}· balance matches bank
				{:else if f.balance}· bank says {formatMoney(f.balance.bank)}, Tanuki {formatMoney(
						f.balance.tanuki
					)}
				{:else}· no balance in file{/if}
			</span>
		{/if}
	{/each}
	{@render children?.()}
</div>

<style>
	.results {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
		margin-bottom: 14px;
	}
	.when {
		font-size: 0.8rem;
	}
	.chip {
		font-size: 0.8rem;
		padding: 2px 8px;
		border-radius: 4px;
		background: var(--surface-2);
	}
	.chip.ok {
		background: var(--accent-soft);
	}
	.chip.warn {
		background: color-mix(in srgb, var(--negative) 15%, transparent);
		color: var(--negative);
	}
</style>
