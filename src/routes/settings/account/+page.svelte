<script lang="ts">
	import { enhance } from '$app/forms';
	import { ago } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let busy = $state(false);
	const since = (iso: string) =>
		new Date(iso).toLocaleDateString(undefined, {
			month: 'short',
			day: 'numeric',
			year: 'numeric'
		});
</script>

<svelte:head><title>Your account · Tanuki</title></svelte:head>

<p class="back"><a href="/settings">Settings</a></p>
<h1>Your account</h1>

<section class="card">
	<h2>{data.login.name}</h2>
	<p class="hint">Signed in as {data.login.email}.</p>
	<form method="POST" action="/signout" class="row">
		<button>Sign out on this device</button>
	</form>
</section>

<section class="card">
	<h2>Signed-in devices</h2>
	<p class="hint">
		Each stays signed in for 30 days after its last visit. Sign out one you don't recognise or no
		longer use.
	</p>
	<ul class="devices">
		{#each data.devices as d (d.id)}
			<li>
				<span class="what">
					<strong>{d.device}</strong>
					{#if d.thisOne}<span class="tag">This device</span>{/if}
					<span class="hint">Signed in {since(d.createdAt)} · last used {ago(d.lastSeenAt)}</span>
				</span>
				{#if !d.thisOne}
					<form method="POST" action="?/device" use:enhance>
						<input type="hidden" name="id" value={d.id} />
						<button>Sign out</button>
					</form>
				{/if}
			</li>
		{/each}
	</ul>
</section>

<section class="card">
	<h2>Change password</h2>
	<form
		method="POST"
		action="?/password"
		class="password"
		use:enhance={() => {
			busy = true;
			return async ({ update }) => {
				await update();
				busy = false;
			};
		}}
	>
		<input type="email" name="email" value={data.login.email} autocomplete="username" hidden />
		<label
			>Current password <input
				name="current"
				type="password"
				autocomplete="current-password"
				required
			/></label
		>
		<label
			>New password <input
				name="next"
				type="password"
				autocomplete="new-password"
				minlength={data.minPassword}
				required
			/></label
		>
		<label
			>New password again <input
				name="again"
				type="password"
				autocomplete="new-password"
				minlength={data.minPassword}
				required
			/></label
		>
		<p class="hint">
			At least {data.minPassword} characters. Your other devices will be signed out.
		</p>
		{#if form?.passwordProblem}<p class="error" role="alert">{form.passwordProblem}</p>{/if}
		{#if form?.passwordSaved}<p class="ok" role="status">Password changed.</p>{/if}
		<button class="primary" disabled={busy}>Change password</button>
	</form>
</section>

<style>
	h1 {
		margin-bottom: 20px;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		padding: 16px 18px;
		max-width: 760px;
		margin-bottom: 16px;
	}
	h2 {
		font-size: 1.05rem;
		margin-bottom: 6px;
	}
	.hint {
		margin: 0;
		font-size: 0.85rem;
		color: var(--text-2);
	}
	.row {
		margin-top: 12px;
	}
	.devices {
		list-style: none;
		padding: 0;
		margin: 12px 0 0;
		display: grid;
		gap: 10px;
	}
	.devices li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.what {
		display: grid;
		gap: 2px;
	}
	.tag {
		font-size: 0.75rem;
		color: var(--accent);
	}
	.password {
		display: grid;
		gap: 12px;
		max-width: 360px;
		margin-top: 10px;
	}
	.password label {
		display: grid;
		gap: 6px;
		font-size: 0.9rem;
	}
	.password button {
		justify-self: start;
	}
	.error {
		color: var(--negative);
		margin: 0;
	}
	.ok {
		color: var(--positive);
		margin: 0;
	}
</style>
