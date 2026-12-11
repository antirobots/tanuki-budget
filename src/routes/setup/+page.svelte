<script lang="ts">
	import { enhance } from '$app/forms';
	import AuthCard from '#lib/components/AuthCard.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let busy = $state(false);
</script>

<AuthCard
	title={data.fresh ? 'Welcome' : 'Set up your login'}
	intro={data.fresh
		? "First, a login for you. You'll be its owner. Then we'll add your accounts."
		: "Tanuki needs a login before anyone can see your budget. You'll be its owner. Everything you've entered so far stays as it is."}
>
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
			>Your name <input name="name" autocomplete="name" required value={form?.name ?? ''} /></label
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
				autocomplete="new-password"
				minlength={data.minPassword}
				required
			/></label
		>
		<label
			>Password again <input
				name="again"
				type="password"
				autocomplete="new-password"
				minlength={data.minPassword}
				required
			/></label
		>
		<p class="hint">
			Trouble getting started? See <a href="/help#address">Help</a>. At least {data.minPassword} characters.
			A few words together is easy to remember.
		</p>
		{#if form?.problem}<p class="error" role="alert">{form.problem}</p>{/if}
		<button class="primary" disabled={busy}>{busy ? 'Setting up…' : 'Set up and sign in'}</button>
	</form>
</AuthCard>
