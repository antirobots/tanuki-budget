<script lang="ts">
	/** ‹ Oct – Dec 2026 › and the shared row of periods, as in the address (period.ts). */
	import { page } from '$app/state';
	import { PERIODS, type Period } from '#lib/period.ts';
	import Segmented from './Segmented.svelte';

	let { period, only }: { period: Period; only?: string[] } = $props();

	/** The same page with another period, starting again from this month. */
	function hrefFor(key: string) {
		const q = new URLSearchParams(page.url.searchParams.toString());
		q.set('period', key);
		q.delete('to');
		q.delete('show');
		return `?${q}`;
	}
	const choices = $derived(
		PERIODS.filter(([k]) => !only || only.includes(k)).map(([key, label]) => ({
			key,
			label,
			href: hrefFor(key)
		}))
	);
</script>

<div class="picker">
	<span class="stepper">
		<a
			class="step"
			href={period.prev ?? undefined}
			aria-disabled={!period.prev}
			aria-label="Earlier"
			data-sveltekit-reset="false"
			data-sveltekit-noscroll
			><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg></a
		>
		<strong class="label">{period.label}</strong>
		<a
			class="step"
			href={period.next ?? undefined}
			aria-disabled={!period.next}
			aria-label="Later"
			data-sveltekit-reset="false"
			data-sveltekit-noscroll
			><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg></a
		>
	</span>
	<Segmented {choices} current={period.key} label="Period" />
</div>

<style>
	.picker {
		display: inline-flex;
		align-items: center;
		gap: 6px 12px;
		flex-wrap: wrap;
		max-width: 100%;
	}
	.stepper {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.label {
		min-width: 9ch;
		text-align: center;
		font-weight: 600;
	}
	.step {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 8px;
		color: var(--text-2);
	}
	.step:hover {
		background: var(--surface-2);
		color: var(--text);
	}
	.step[aria-disabled='true'] {
		opacity: 0.3;
		pointer-events: none;
	}
	.step svg {
		width: 18px;
		height: 18px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
	}
</style>
