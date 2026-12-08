<script lang="ts">
	import { enhance } from '$app/forms';
	import AuthCard from '#lib/components/AuthCard.svelte';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
	let busy = $state(false);
</script>

<AuthCard title="Sign in">
	<form
		method="POST"
		use:enhance={() => {
			busy = true;
			return async ({ update }) => {
				await update({ reset: false });
				busy = false;
			};
		}}
	>
		<label
			>Email <input
				name="email"
				type="email"
				autocomplete="username"
				required
				value={form?.email ?? ''}
			/></label
		>
		<label
			>Password <input
				name="password"
				type="password"
				autocomplete="current-password"
				required
			/></label
		>
		{#if form?.problem}<p class="error" role="alert">{form.problem}</p>{/if}
		<button class="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
		<p class="hint">
			Forgot your password? The owner can reset it for you. If you're the owner, the way back in is
			in Tanuki's notes for whoever runs the server.
		</p>
	</form>
</AuthCard>
