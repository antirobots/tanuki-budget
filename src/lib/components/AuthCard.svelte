<!-- The card the sign-in, setup and reset pages sit in: no sidebar, nothing private. -->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let { title, intro, children }: { title: string; intro?: string; children: Snippet } = $props();
</script>

<svelte:head><title>{title} · Tanuki</title></svelte:head>

<section class="auth">
	<p class="brand">Tanuki</p>
	<h1>{title}</h1>
	{#if intro}<p class="intro">{intro}</p>{/if}
	{@render children()}
</section>

<style>
	.auth {
		width: min(400px, 100%);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 28px 24px;
	}
	.brand {
		margin: 0 0 18px;
		font-weight: 700;
		color: var(--accent);
	}
	h1 {
		font-size: 1.35rem;
		margin: 0 0 8px;
	}
	.intro {
		margin: 0 0 18px;
		color: var(--text-2);
		font-size: 0.92rem;
	}
	.auth :global(form) {
		display: grid;
		gap: 14px;
	}
	.auth :global(label) {
		display: grid;
		gap: 6px;
		font-size: 0.9rem;
	}
	.auth :global(input) {
		width: 100%;
	}
	.auth :global(.error) {
		color: var(--negative);
		margin: 0;
		font-size: 0.9rem;
	}
	.auth :global(.hint) {
		color: var(--text-2);
		font-size: 0.82rem;
		margin: 0;
	}
	.auth :global(button) {
		justify-self: start;
	}
</style>
