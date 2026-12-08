<script lang="ts" module>
	export interface DonutSlice {
		key: string;
		name: string;
		amount: number;
		color: string;
	}
</script>

<script lang="ts">
	/**
	 * A ring chart: slices with a 2px gap, the total in the middle (or the slice pointed
	 * at), clickable slices.
	 */
	import { formatMoney } from '#lib/money.ts';

	interface Props {
		slices: DonutSlice[];
		total: number;
		label: string;
		selected: string | null;
		onpick: (key: string) => void;
		/** Pointed at (shared with the list beside it). */
		hover: string | null;
		onhover: (key: string | null) => void;
	}
	let { slices, total, label, selected, onpick, hover, onhover }: Props = $props();

	const R = 100;
	const r = 66;
	const GAP = 2;

	const arcs = $derived.by(() => {
		const sum = slices.reduce((s, x) => s + x.amount, 0) || 1;
		let a = -Math.PI / 2;
		return slices.map((s) => {
			const sweep = (s.amount / sum) * Math.PI * 2;
			const start = a;
			a += sweep;
			return { ...s, start, end: a, share: s.amount / sum };
		});
	});

	/** One slice as a path, trimmed by the gap at both ends (on both radii). */
	function path(start: number, end: number, grow: number) {
		const outer = R + grow;
		if (end - start >= Math.PI * 2 - 1e-6) {
			// A single slice: a full ring.
			return `M ${-outer} 0 A ${outer} ${outer} 0 1 1 ${outer} 0 A ${outer} ${outer} 0 1 1 ${-outer} 0 Z
			        M ${-r} 0 A ${r} ${r} 0 1 0 ${r} 0 A ${r} ${r} 0 1 0 ${-r} 0 Z`;
		}
		const go = GAP / 2 / outer;
		const gi = GAP / 2 / r;
		const s0 = start + go;
		const e0 = Math.max(s0, end - go);
		const s1 = start + gi;
		const e1 = Math.max(s1, end - gi);
		const large = e0 - s0 > Math.PI ? 1 : 0;
		const p = (rad: number, ang: number) =>
			`${(rad * Math.cos(ang)).toFixed(2)} ${(rad * Math.sin(ang)).toFixed(2)}`;
		return `M ${p(outer, s0)} A ${outer} ${outer} 0 ${large} 1 ${p(outer, e0)}
		        L ${p(r, e1)} A ${r} ${r} 0 ${large} 0 ${p(r, s1)} Z`;
	}

	const focus = $derived(arcs.find((a) => a.key === (hover ?? selected)) ?? null);
</script>

<svg viewBox="-110 -110 220 220" role="img" aria-label="{label}: {formatMoney(total)}">
	{#each arcs as a (a.key)}
		<path
			d={path(a.start, a.end, hover === a.key ? 4 : 0)}
			fill={a.color}
			fill-rule="evenodd"
			class:dim={(hover ?? selected) !== null && (hover ?? selected) !== a.key}
			role="button"
			tabindex="0"
			aria-label="{a.name}: {formatMoney(a.amount)}"
			onpointerenter={() => onhover(a.key)}
			onpointerleave={() => onhover(null)}
			onfocus={() => onhover(a.key)}
			onblur={() => onhover(null)}
			onclick={() => onpick(a.key)}
			onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && onpick(a.key)}
		/>
	{/each}
	<g class="middle" pointer-events="none">
		{#if focus}
			<text y="-14" class="small"
				>{focus.name.length > 22 ? focus.name.slice(0, 21) + '…' : focus.name}</text
			>
			<text y="10" class="big">{formatMoney(focus.amount)}</text>
			<text y="28" class="small">{Math.round(focus.share * 100)}% of {formatMoney(total)}</text>
		{:else}
			<text y="-10" class="small">{label}</text>
			<text y="14" class="big">{formatMoney(total)}</text>
		{/if}
	</g>
</svg>

<style>
	svg {
		width: 100%;
		max-width: 340px;
		display: block;
		margin: 0 auto;
		overflow: visible;
	}
	path {
		cursor: pointer;
		transition:
			opacity 0.15s,
			d 0.15s;
		outline: none;
	}
	path.dim {
		opacity: 0.35;
	}
	text {
		text-anchor: middle;
		fill: var(--text);
		font-family: var(--font);
	}
	.small {
		font-size: 9px;
		fill: var(--text-2);
	}
	.big {
		font-size: 17px;
		font-weight: 650;
		font-variant-numeric: tabular-nums;
	}
</style>
