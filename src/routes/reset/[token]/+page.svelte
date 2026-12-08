<script lang="ts">
	import { enhance } from '$app/forms';
	import AuthCard from '#lib/components/AuthCard.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let busy = $state(false);
</script>

{#if data.email}
	<AuthCard
		title="Choose a new password"
		intro="For {data.name} ({data.email}). Every device signed in to this login will be signed out."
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
			<input type="email" name="email" value={data.email} autocomplete="username" hidden />
			<label
				>New password <input
					name="password"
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
			<p class="hint">At least {data.minPassword} characters.</p>
			{#if form?.problem}<p class="error" role="alert">{form.problem}</p>{/if}
			<button class="primary" disabled={busy}>{busy ? 'Saving…' : 'Save and sign in'}</button>
		</form>
	</AuthCard>
{:else}
	<AuthCard
		title="This link doesn't work"
		intro="It has expired (links last an hour) or was already used. Ask for a new one."
	>
		<p><a href="/signin">Sign in</a></p>
	</AuthCard>
{/if}
