<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { FONTS, THEMES, type FontKey, type Theme } from '#lib/appearance.ts';
	import { ago, plainAmount } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data, form: result }: PageProps = $props();

	// What's picked shows at once; the form saves it in the background.
	let theme: Theme = $state(untrack(() => data.appearance.theme));
	let font: FontKey = $state(untrack(() => data.appearance.font));
	let form: HTMLFormElement | undefined = $state();

	function pick() {
		document.documentElement.dataset.theme = theme;
		document.documentElement.dataset.font = font;
		form?.requestSubmit();
	}

	const SWATCHES: Record<Theme, string[]> = {
		system: ['#fffbeb', '#644ac9', '#282a36', '#bd93f9'],
		light: ['#fffbeb', '#644ac9', '#14710a', '#cb3a2a'],
		dark: ['#282a36', '#bd93f9', '#50fa7b', '#ff6e6e'],
		solarized: ['#fdf6e3', '#268bd2', '#859900', '#dc322f'],
		latte: ['#eff1f5', '#8839ef', '#40a02b', '#d20f39'],
		everforest: ['#2d353b', '#7fbbb3', '#a7c080', '#e67e80'],
		gruvbox: ['#282828', '#fe8019', '#b8bb26', '#fb4934']
	};

	const when = (iso: string) =>
		new Date(iso).toLocaleString(undefined, {
			weekday: 'short',
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit'
		});

	const bankLine = $derived.by(() => {
		const b = data.bank;
		if (!b.connected) return 'Not connected. Transactions come from files you download.';
		const accounts = `${b.linked} account${b.linked === 1 ? '' : 's'}`;
		const fetched = b.fetchedAt ? `, last fetched ${ago(b.fetchedAt)}` : '';
		return `Connected for ${accounts}${fetched}.`;
	});
	const rulesLine = $derived(
		data.rules === 0
			? 'None yet. Pin a payee to a category from the Inbox or here.'
			: `${data.rules} payee${data.rules === 1 ? '' : 's'} pinned to a category.`
	);
</script>

<svelte:head><title>Settings · Tanuki</title></svelte:head>

<h1>Settings</h1>

<div class="groups">
	<section class="group" aria-labelledby="g-look">
		<h2 id="g-look">Appearance</h2>
		<form
			method="POST"
			action="?/appearance"
			class="panel"
			bind:this={form}
			use:enhance={() =>
				async ({ update }) => {
					await update({ reset: false, invalidateAll: false });
				}}
		>
			<fieldset class="row stack">
				<legend>Light or dark</legend>
				<div class="choices themes">
					{#each Object.entries(THEMES) as [key, t] (key)}
						<label class="choice" class:on={theme === key}>
							<input type="radio" name="theme" value={key} bind:group={theme} onchange={pick} />
							<span class="swatches" aria-hidden="true">
								{#each SWATCHES[key as Theme] as c (c)}<i style:background={c}></i>{/each}
							</span>
							<span class="sample"
								><strong>{t.label}</strong><span class="note">{t.note}</span></span
							>
						</label>
					{/each}
				</div>
			</fieldset>
			<fieldset class="row stack">
				<legend>Font</legend>
				<div class="choices fonts">
					{#each Object.entries(FONTS) as [key, f] (key)}
						<label class="choice" class:on={font === key}>
							<input type="radio" name="font" value={key} bind:group={font} onchange={pick} />
							<span class="sample" style:font-family="{f.family}, system-ui, sans-serif">
								<strong>{f.label}</strong>
								<span class="num">Groceries $1,284.56</span>
							</span>
						</label>
					{/each}
				</div>
			</fieldset>
		</form>
	</section>

	<section class="group" aria-labelledby="g-budget">
		<h2 id="g-budget">Budget</h2>
		<div class="panel">
			{#if data.guide}
				<form
					method="POST"
					action={data.guide.visible ? '?/hideGuide' : '?/showGuide'}
					use:enhance
					class="row"
				>
					<span class="text">
						<span class="label">Get started guide</span>
						<span class="detail"
							>{data.guide.visible ? 'Showing' : 'Hidden'} on the Inbox and Budget pages: {data
								.guide.done} of {data.guide.of} steps done.</span
						>
					</span>
					<span class="control"><button>{data.guide.visible ? 'Hide' : 'Show again'}</button></span>
				</form>
			{/if}
			<form
				method="POST"
				action="?/everyday"
				use:enhance={() =>
					async ({ update }) =>
						// Keep the ticks as saved: a reset would clear boxes that didn't change.
						update({ reset: false })}
				class="row stack"
			>
				<fieldset class="everyday">
					<legend class="text">
						<span class="label">Everyday spending</span>
						<span class="detail"
							>Spending pace compares these groups' spending with what you've assigned to them.
							Leave all unticked to turn it off.</span
						>
					</legend>
					<div class="ticks">
						{#each data.everyday as g (g.id)}
							<label class="tick">
								<input type="checkbox" name="group" value={g.id} checked={g.everyday} />
								{#if g.icon}<span aria-hidden="true">{g.icon}</span>{/if}
								{g.name}
							</label>
						{/each}
					</div>
				</fieldset>
				<span class="control"><button>Save</button></span>
				{#if result?.everydaySaved}<p class="note ok" role="status">Saved.</p>{/if}
			</form>
		</div>
	</section>

	<section class="group" aria-labelledby="g-money">
		<h2 id="g-money">Banks and accounts</h2>
		<div class="panel">
			<a href="/settings/bank" class="row link">
				<span class="text">
					<span class="label">Bank connection</span>
					<span class="detail" class:bad={data.bank.problem || data.bank.quiet.length}>
						{data.bank.problem ?? bankLine}
						{#if data.bank.quiet.length}
							Nothing new lately from {data.bank.quiet.join(' or ')}.{/if}
						{#if data.bank.toLink}
							{data.bank.toLink} more waiting to be linked.{/if}
					</span>
				</span>
				<span class="chevron" aria-hidden="true"></span>
			</a>
			<a href="/settings/rules" class="row link">
				<span class="text">
					<span class="label">Payee rules</span>
					<span class="detail">{rulesLine}</span>
				</span>
				<span class="chevron" aria-hidden="true"></span>
			</a>
			<form method="POST" action="?/forecast" use:enhance class="row">
				<label class="text" for="warn-below">
					<span class="label">Low balance warning</span>
					<span class="detail"
						>Look ahead warns when a cash account would drop below this. One that's always lower,
						like a wallet, only warns if it would drop further.</span
					>
				</label>
				<span class="control">
					<span class="money">
						$<input
							id="warn-below"
							name="warnBelow"
							inputmode="decimal"
							value={plainAmount(data.warnBelow)}
						/>
					</span>
					<button>Save</button>
				</span>
				{#if result?.warnSaved}<p class="note ok" role="status">Saved.</p>{/if}
				{#if result?.warnProblem}<p class="note bad" role="alert">{result.warnProblem}</p>{/if}
			</form>
		</div>
	</section>

	<section class="group" aria-labelledby="g-safe">
		<h2 id="g-safe">Your login and data</h2>
		<div class="panel">
			<a href="/settings/account" class="row link">
				<span class="text">
					<span class="label">Your account</span>
					<span class="detail">{data.login.name}, {data.login.email}. Password and devices.</span>
				</span>
				<span class="chevron" aria-hidden="true"></span>
			</a>
			<form method="POST" action="?/backup" use:enhance class="row">
				<span class="text">
					<span class="label">
						<span class="dot" class:stale={data.backup.stale} aria-hidden="true"></span>
						Backups
					</span>
					<span class="detail" class:bad={data.backup.stale}>
						{#if data.backup.lastAt}
							Last backup {when(data.backup.lastAt)}. {data.backup.count}
							{data.backup.count === 1 ? 'copy' : 'copies'} kept.
						{:else}
							No backup yet.
						{/if}
						Tanuki makes one every night, and keeps the last 30 days and the first of each month.
					</span>
				</span>
				<span class="control"><button>Back up now</button></span>
				{#if result?.backedUp}<p class="note ok" role="status">Backed up.</p>{/if}
				{#if result?.backupProblem}<p class="note bad" role="alert">{result.backupProblem}</p>{/if}
			</form>
		</div>
	</section>
</div>

<style>
	h1 {
		margin-bottom: 28px;
	}
	.groups {
		display: grid;
		gap: 36px;
		max-width: 960px;
	}
	/* A group: its name on the left, its settings in one panel on the right. */
	.group {
		display: grid;
		grid-template-columns: 200px minmax(0, 1fr);
		gap: 8px 32px;
		align-items: start;
	}
	.group h2 {
		font-size: 1rem;
		padding-top: 14px;
	}
	.panel {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
	}
	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: 6px 20px;
		padding: 14px 18px;
		margin: 0;
		border: 0;
		border-top: 1px solid var(--line);
		min-width: 0;
	}
	.row:first-child {
		border-top: 0;
	}
	.row.stack {
		grid-template-columns: minmax(0, 1fr);
	}
	.everyday {
		margin: 0;
		padding: 0;
		border: 0;
		min-width: 0;
	}
	.ticks {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 18px;
		clear: both;
	}
	.tick {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		cursor: pointer;
	}
	legend {
		float: left;
		width: 100%;
		padding: 0;
		margin-bottom: 10px;
		font-weight: 600;
	}
	.text {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.label {
		font-weight: 600;
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.detail {
		font-size: 0.86rem;
		color: var(--text-2);
		max-width: 62ch;
	}
	.bad {
		color: var(--negative);
	}
	.ok {
		color: var(--positive);
	}
	.note {
		grid-column: 1 / -1;
		margin: 0;
		font-size: 0.86rem;
	}
	.control {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.money {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.money input {
		width: 7.5em;
		text-align: right;
	}

	/* Rows that open another page: the whole row is the link. */
	.link {
		text-decoration: none;
		color: inherit;
	}
	.link:hover {
		background: var(--surface-2);
	}
	.panel > .link:first-child {
		border-radius: var(--radius) var(--radius) 0 0;
	}
	.panel > .link:last-child {
		border-radius: 0 0 var(--radius) var(--radius);
	}
	.chevron {
		width: 8px;
		height: 8px;
		border-top: 2px solid var(--text-2);
		border-right: 2px solid var(--text-2);
		transform: rotate(45deg);
		margin-right: 4px;
	}

	/* The backup's health at a glance. */
	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--positive);
	}
	.dot.stale {
		background: var(--negative);
	}

	.choices {
		display: grid;
		gap: 8px;
	}
	/* "Same as this device" on its own, then the light themes, then the dark ones. */
	.themes {
		grid-template-columns: repeat(3, minmax(0, 1fr));
	}
	.themes .choice:first-child {
		grid-column: 1 / -1;
	}
	.fonts {
		grid-template-columns: repeat(3, minmax(0, 1fr));
	}
	.choice {
		display: flex;
		align-items: center;
		gap: 10px;
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 9px 12px;
		cursor: pointer;
		min-width: 0;
	}
	.choice:hover {
		background: var(--surface-2);
	}
	.choice.on {
		border-color: var(--accent);
		background: var(--accent-soft);
	}
	.choice input {
		accent-color: var(--accent);
		margin: 0;
		flex: none;
	}
	.choice:has(input:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.swatches {
		display: flex;
		flex: none;
	}
	.swatches i {
		width: 12px;
		height: 20px;
		border: 1px solid var(--line);
	}
	.swatches i:first-child {
		border-radius: 4px 0 0 4px;
	}
	.swatches i:last-child {
		border-radius: 0 4px 4px 0;
	}
	.sample {
		display: grid;
		line-height: 1.3;
		min-width: 0;
	}
	.sample .note {
		font-size: 0.86rem;
		color: var(--text-2);
	}
	.sample .num {
		text-align: left;
		font-size: 0.86rem;
		color: var(--text-2);
	}

	/* Narrow: the group name sits above its panel. */
	@container page (max-width: 720px) {
		.group {
			grid-template-columns: minmax(0, 1fr);
		}
		.group h2 {
			padding-top: 0;
		}
		.themes {
			grid-template-columns: minmax(0, 1fr);
		}
		.fonts {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.row {
			grid-template-columns: minmax(0, 1fr);
		}
		.link {
			grid-template-columns: minmax(0, 1fr) auto;
		}
	}
	@container page (min-width: 721px) and (max-width: 900px) {
		.fonts {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
</style>
