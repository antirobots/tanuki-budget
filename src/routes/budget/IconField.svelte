<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { tick } from 'svelte';
	import EmojiPicker from '#lib/components/EmojiPicker.svelte';

	interface Props {
		action: string;
		fields: Record<string, string | number>;
		icon: string | null;
		submit: SubmitFunction;
	}
	let { action, fields, icon, submit }: Props = $props();

	let form: HTMLFormElement | undefined = $state();
	let chosen = $state('');
</script>

<!-- Picking an icon saves it straight away. -->
<form method="POST" {action} use:enhance={submit} bind:this={form}>
	{#each Object.entries(fields) as [name, value] (name)}
		<input type="hidden" {name} {value} />
	{/each}
	<input type="hidden" name="icon" value={chosen} />
	<EmojiPicker
		value={icon}
		onpick={async (e) => {
			chosen = e ?? '';
			await tick();
			form?.requestSubmit();
		}}
	/>
</form>
