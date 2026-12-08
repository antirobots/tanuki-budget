<script lang="ts">
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	/** On a narrow screen the tabs scroll sideways: keep the open one in view. */
	let tabs: HTMLElement | undefined = $state();
	$effect(() => {
		void page.url.pathname;
		const on = tabs?.querySelector<HTMLElement>('[aria-current]');
		// Sideways only: scrollIntoView would also move the page.
		if (tabs && on && on.offsetLeft + on.offsetWidth > tabs.scrollLeft + tabs.clientWidth)
			tabs.scrollLeft = on.offsetLeft + on.offsetWidth - tabs.clientWidth + 32;
	});

	const TABS = [
		['spending', 'Spending'],
		['pace', 'Pace'],
		['review', 'Review'],
		['tags', 'Tags'],
		['trends', 'Trends'],
		['income', 'Income vs expense'],
		['age', 'Age of money'],
		['net-worth', 'Net worth'],
		['ahead', 'Look ahead'],
		['subscriptions', 'Subscriptions']
	] as const;
	/** Keep the chosen period when moving between tabs that use one. */
	const carry = $derived.by(() => {
		const q = new URLSearchParams();
		for (const k of ['period', 'to']) {
			const v = page.url.searchParams.get(k);
			if (v) q.set(k, v);
		}
		return q.size ? `?${q}` : '';
	});
</script>

<nav class="tabs" aria-label="Insights" bind:this={tabs}>
	{#each TABS as [slug, label] (slug)}
		{@const here = page.url.pathname === `/insights/${slug}`}
		<a
			href="/insights/{slug}{['pace', 'age', 'net-worth', 'ahead', 'subscriptions'].includes(slug)
				? ''
				: carry}"
			aria-current={here ? 'page' : undefined}>{label}</a
		>
	{/each}
</nav>

{@render children()}

<style>
	.tabs {
		position: relative; /* tabs' offsetLeft is measured from the row */
		display: flex;
		gap: 4px;
		margin: -4px 0 20px;
		border-bottom: 1px solid var(--line);
		overflow-x: auto;
		scrollbar-width: none;
	}
	.tabs a {
		flex: none;
		padding: 8px 12px 10px;
		color: var(--text-2);
		text-decoration: none;
		font-weight: 500;
		border-bottom: 2px solid transparent;
		margin-bottom: -1px;
	}
	.tabs a:hover {
		color: var(--text);
	}
	.tabs a[aria-current='page'] {
		color: var(--text);
		border-bottom-color: var(--accent);
	}
	/* More tabs than fit: fade the right edge so it reads as "scroll for more". */
	@media (max-width: 760px) {
		.tabs {
			padding-right: 32px;
			mask-image: linear-gradient(to right, #000 calc(100% - 32px), transparent);
		}
	}
</style>
