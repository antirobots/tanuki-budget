<script lang="ts">
	import type { AccountIcon } from '#lib/server/queries.ts';

	interface Props {
		icon: AccountIcon | null;
		/** Used for a plain stand-in when there's no icon yet. */
		kind: string;
		size?: string;
	}
	let { icon, kind, size = '1.5em' }: Props = $props();

	const FALLBACK: Record<string, string> = {
		cash: '🏦',
		credit: '💳',
		loan: '🏠',
		investment: '📈',
		tracking: '📊'
	};

	/** Dark letters on light colours, white on dark ones. */
	function textOn(hex: string): string {
		const n = parseInt(hex.slice(1), 16);
		const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
		return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#1d1c1a' : '#ffffff';
	}
</script>

<span class="account-icon" style="--size: {size}" aria-hidden="true">
	{#if icon?.kind === 'emoji'}
		<span class="emoji">{icon.emoji}</span>
	{:else if icon?.kind === 'badge'}
		<span
			class="badge"
			class:long={icon.letters.length > 2}
			style="background: {icon.color}; color: {textOn(icon.color)}">{icon.letters}</span
		>
	{:else if icon?.kind === 'image'}
		<img src={icon.src} alt="" />
	{:else}
		<span class="emoji fallback">{FALLBACK[kind] ?? '🏦'}</span>
	{/if}
</span>

<style>
	.account-icon {
		display: inline-grid;
		place-items: center;
		width: var(--size);
		height: var(--size);
		flex: none;
	}
	/* Emoji glyphs sit a little high in their line; a grid centres them properly. */
	.emoji {
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		font-size: calc(var(--size) * 0.75);
		line-height: 1;
		text-align: center;
	}
	.fallback {
		opacity: 0.55;
		filter: grayscale(0.6);
	}
	.badge {
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		border-radius: 25%;
		font-size: calc(var(--size) * 0.42);
		font-weight: 700;
		letter-spacing: -0.02em;
		line-height: 1;
	}
	.badge.long {
		font-size: calc(var(--size) * 0.34);
	}
	img {
		width: 100%;
		height: 100%;
		object-fit: contain;
		border-radius: 20%;
	}
</style>
