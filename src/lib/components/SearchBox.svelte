<script lang="ts">
	/**
	 * The sidebar's search: matches drop down as you type; pick one to open it in its account,
	 * or press Enter for the full list. "/" anywhere jumps here.
	 */
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { formatMoney } from '#lib/money.ts';
	import { shortDate } from '#lib/format.ts';

	let { today, onpick }: { today: string; onpick?: () => void } = $props();

	interface Hit {
		id: number;
		date: string;
		payee: string;
		category: string | null;
		account: string;
		accountId: number;
		amount: number;
	}
	let text = $state(page.url.pathname === '/search' ? (page.url.searchParams.get('q') ?? '') : '');
	let found: { count: number; total: number; rows: Hit[] } | null = $state(null);
	let open = $state(false);
	let at = $state(-1);
	let input: HTMLInputElement | undefined = $state();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let asked = 0;

	function typed() {
		clearTimeout(timer);
		at = -1;
		if (!text.trim()) {
			found = null;
			return;
		}
		timer = setTimeout(look, 200);
	}
	async function look() {
		const ask = ++asked;
		try {
			const res = await fetch(`/search/found?q=${encodeURIComponent(text)}`);
			if (ask !== asked || !res.ok) return;
			found = await res.json();
			open = true;
		} catch {
			// Not reachable: Enter still opens the full list.
		}
	}
	const allHref = () => `/search?q=${encodeURIComponent(text.trim())}`;
	function leave(href: string) {
		open = false;
		input?.blur();
		onpick?.();
		goto(href);
	}
	const hitHref = (h: Hit) => `/accounts/${h.accountId}?show=${h.id}`;

	function key(e: KeyboardEvent) {
		const rows = found?.rows ?? [];
		if (e.key === 'ArrowDown' && rows.length) {
			e.preventDefault();
			open = true;
			at = (at + 1) % rows.length;
		} else if (e.key === 'ArrowUp' && rows.length) {
			e.preventDefault();
			at = at <= 0 ? rows.length - 1 : at - 1;
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (open && at >= 0 && rows[at]) leave(hitHref(rows[at]));
			else if (text.trim()) leave(allHref());
		} else if (e.key === 'Escape') {
			if (open) open = false;
			else {
				text = '';
				found = null;
				input?.blur();
			}
		}
	}
	function slash(e: KeyboardEvent) {
		const t = e.target as HTMLElement;
		if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
		if (t.closest('input, textarea, select, [contenteditable]')) return;
		e.preventDefault();
		input?.focus();
	}
</script>

<svelte:window onkeydown={slash} />

<div
	class="search"
	role="search"
	onfocusout={(e) => {
		if (!e.currentTarget.contains(e.relatedTarget as Node)) open = false;
	}}
>
	<input
		bind:this={input}
		bind:value={text}
		type="search"
		placeholder="Search  /"
		aria-label="Search transactions"
		autocomplete="off"
		role="combobox"
		aria-expanded={open && !!found}
		aria-controls="search-hits"
		oninput={typed}
		onkeydown={key}
		onfocus={() => found && (open = true)}
	/>
	{#if open && found}
		<div class="drop" id="search-hits">
			{#if found.count}
				<p class="sum">
					<span>{found.count} found</span>
					<span class="num" class:neg={found.total < 0}>{formatMoney(found.total)}</span>
				</p>
				<ul role="listbox" aria-label="Matches">
					{#each found.rows as h, i (h.id)}
						<li role="option" aria-selected={i === at}>
							<a
								href={hitHref(h)}
								class:at={i === at}
								onclick={(e) => {
									e.preventDefault();
									leave(hitHref(h));
								}}
							>
								<span class="payee">{h.payee}</span>
								<span class="num amount" class:neg={h.amount < 0}>{formatMoney(h.amount)}</span>
								<span class="meta"
									>{shortDate(h.date, today)}{h.category ? ` · ${h.category}` : ''} · {h.account}</span
								>
							</a>
						</li>
					{/each}
				</ul>
				<a
					class="all"
					href={allHref()}
					onclick={(e) => {
						e.preventDefault();
						leave(allHref());
					}}>{found.count > found.rows.length ? `See all ${found.count}` : 'Open as a list'}</a
				>
			{:else}
				<p class="none">Nothing found.</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	.search {
		position: relative;
		margin: 0 0 12px;
	}
	input {
		width: 100%;
		box-sizing: border-box;
		font: inherit;
		font-size: 0.92rem;
		color: var(--text);
		background: var(--surface-2);
		border: 1px solid var(--line);
		border-radius: 8px;
		padding: 6px 10px;
	}
	input:focus {
		outline: 2px solid var(--accent);
		outline-offset: -1px;
		background: var(--surface);
	}
	.drop {
		position: absolute;
		z-index: 20;
		top: calc(100% + 4px);
		left: 0;
		right: 0;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.14);
		padding: 6px;
		box-sizing: border-box;
	}
	.sum,
	.none {
		display: flex;
		justify-content: space-between;
		margin: 2px 6px 6px;
		font-size: 0.82rem;
		color: var(--text-2);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li a {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 0 8px;
		padding: 5px 6px;
		border-radius: 6px;
		color: var(--text);
		text-decoration: none;
		font-size: 0.9rem;
	}
	li a:hover,
	li a.at {
		background: var(--accent-soft);
	}
	.payee {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 500;
	}
	.meta {
		grid-column: 1 / -1;
		font-size: 0.78rem;
		color: var(--text-2);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.neg {
		color: var(--negative);
	}
	.all {
		display: block;
		margin-top: 4px;
		padding: 5px 6px;
		border-top: 1px solid var(--line);
		font-size: 0.85rem;
		color: var(--accent);
		text-decoration: none;
	}
	.all:hover {
		text-decoration: underline;
	}
</style>
