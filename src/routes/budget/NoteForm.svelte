<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';

	interface Props {
		action: string;
		/** Hidden fields saying what the note belongs to. */
		fields: Record<string, string | number>;
		note: string;
		submit: SubmitFunction;
		placeholder?: string;
	}
	let { action, fields, note, submit, placeholder = 'Add a note…' }: Props = $props();

	let form: HTMLFormElement | undefined = $state();
	let text = $state('');
	$effect(() => {
		text = note;
	});
</script>

<!-- Saved when you leave the box. -->
<form method="POST" {action} use:enhance={submit} bind:this={form}>
	{#each Object.entries(fields) as [name, value] (name)}
		<input type="hidden" {name} {value} />
	{/each}
	<textarea
		name="note"
		rows="3"
		bind:value={text}
		{placeholder}
		aria-label="Note"
		onblur={() => {
			if (text.trim() !== note) form?.requestSubmit();
		}}></textarea>
</form>

<style>
	textarea {
		width: 100%;
		box-sizing: border-box;
		resize: vertical;
		font: inherit;
		color: var(--text);
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 8px;
	}
</style>
