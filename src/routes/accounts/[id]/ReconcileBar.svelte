<script lang="ts">
	/**
	 * Reconciling (as in YNAB): does the bank's balance match what has cleared? Yes locks
	 * those transactions; no takes the bank's balance and adds an adjustment for the
	 * difference.
	 */
	import { enhance, type SubmitFunction } from '$app/forms';
	import { formatMoney } from '#lib/money.ts';

	interface Props {
		/** Everything but pending. */
		cleared: number;
		/** Cards: balances are asked for as what you owe. */
		card: boolean;
		onBudget: boolean;
		submit: SubmitFunction;
		busy: boolean;
		onclose: () => void;
	}
	let { cleared, card, onBudget, submit, busy, onclose }: Props = $props();

	/** After "No": typing the bank's balance. */
	let typing = $state(false);
	let typed = $state('');

	const shown = $derived(card ? -cleared : cleared);

	const done: SubmitFunction = (input) => {
		const after = submit(input);
		return async (opts) => {
			if (typeof after === 'function') await after(opts);
			if (opts.result.type === 'success') onclose();
		};
	};
</script>

<form method="POST" action="?/reconcile" use:enhance={done} class="bar">
	{#if !typing}
		<span class="ask"
			>{card ? 'Does the bank say you owe' : "Is the bank's balance"}
			<strong><span class="num">{formatMoney(shown)}</span>?</strong>
			<span class="muted">Not counting pending transactions.</span></span
		>
		<button class="primary" name="matches" value="yes" disabled={busy}>Yes</button>
		<button type="button" onclick={() => (typing = true)}>No</button>
		<button type="button" class="link" onclick={onclose}>Cancel</button>
	{:else}
		<label class="ask"
			>{card ? 'What the bank says you owe' : "The bank's balance"}
			<span class="muted">(not counting pending)</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input name="balance" inputmode="decimal" bind:value={typed} placeholder="0.00" autofocus />
		</label>
		<span class="muted hint"
			>Tanuki adds a balance adjustment for any difference{onBudget
				? ' (from or to Ready to Assign)'
				: ''}, and locks what has cleared.</span
		>
		<button class="primary" disabled={busy || !typed.trim()}>Reconcile</button>
		<button type="button" class="link" onclick={onclose}>Cancel</button>
	{/if}
</form>

<style>
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 10px;
		padding: 10px 14px;
		margin-bottom: 14px;
		background: var(--surface);
		border: 1px solid var(--accent);
		border-radius: var(--radius);
	}
	.ask {
		flex: 1 1 320px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
	}
	.hint {
		flex: 1 1 100%;
		font-size: 0.85rem;
		order: 5;
	}
	input,
	button {
		font: inherit;
		color: var(--text);
	}
	input {
		width: 130px;
		text-align: right;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--bg);
		padding: 5px 8px;
	}
	button {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 5px 14px;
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
		color: var(--accent);
		font-weight: 500;
	}
	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
