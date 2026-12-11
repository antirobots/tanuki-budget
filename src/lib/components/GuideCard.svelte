<!-- The "Get started" card for a new install: four first steps, each ticking itself off. -->
<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import type { GuideState } from '#lib/server/guide.ts';

	let { guide }: { guide: GuideState | null } = $props();

	const doneCount = $derived(guide?.steps.filter((s) => s.done).length ?? 0);
	const back = $derived(page.url.pathname + page.url.search);
</script>

{#if guide?.visible}
	<section class="guide card" aria-labelledby="guide-title">
		<header>
			<h2 id="guide-title">
				{guide.allDone ? "You're all set" : 'Get started'}
				<span class="muted count">· {doneCount} of {guide.steps.length}</span>
			</h2>
			<form method="POST" action="/settings?/hideGuide" use:enhance>
				<input type="hidden" name="back" value={back} />
				<button class="link" title="You can bring it back in Settings">
					{guide.allDone ? 'Close' : 'Hide for now'}
				</button>
			</form>
		</header>
		{#if guide.allDone}
			<p class="muted">
				Your accounts, categories and first transactions are in. Everything else is in the sidebar.
			</p>
		{/if}
		<ol>
			{#each guide.steps as s (s.key)}
				<li class:done={s.done}>
					<span class="tick" aria-hidden="true">{s.done ? '✓' : ''}</span>
					<div class="what">
						<a href={s.href}>{s.title}</a>
						<span class="muted">{s.text}</span>
						<span class="sr-only">{s.done ? 'Done' : 'Not done yet'}</span>
					</div>
					{#if s.key === 'categories' && !s.done}
						<form method="POST" action="/settings?/categoriesOk" use:enhance>
							<input type="hidden" name="back" value={back} />
							<button>They look right</button>
						</form>
					{/if}
				</li>
			{/each}
		</ol>
	</section>
{/if}

<style>
	.guide {
		margin: 0 0 16px;
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 12px;
	}
	h2 {
		margin: 0;
		font-size: 1.05rem;
	}
	.count {
		font-weight: 400;
		font-size: 0.9rem;
	}
	ol {
		list-style: none;
		margin: 10px 0 0;
		padding: 0;
		display: grid;
		gap: 8px;
	}
	li {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.tick {
		flex: none;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		border: 1.5px solid var(--line);
		display: grid;
		place-items: center;
		font-size: 0.8rem;
		font-weight: 700;
	}
	li.done .tick {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--surface);
	}
	li.done .what a {
		text-decoration: line-through;
		color: inherit;
	}
	.what {
		flex: 1;
		display: grid;
		gap: 1px;
		min-width: 0;
	}
	.what a {
		font-weight: 600;
	}
	.what .muted {
		font-size: 0.88rem;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
</style>
