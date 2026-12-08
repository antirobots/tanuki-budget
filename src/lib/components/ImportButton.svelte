<script lang="ts">
	import { act } from '#lib/forms.ts';
	import { enhance, type SubmitFunction } from '$app/forms';

	interface Props {
		submit: SubmitFunction;
		/** Where dropped files go, shown while dragging: "Drop to import into …". */
		into?: string;
	}
	let { submit, into }: Props = $props();

	let form: HTMLFormElement | undefined = $state();
	let input: HTMLInputElement | undefined = $state();
	let dragging = $state(false);

	const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;

	function drop(e: DragEvent) {
		if (!hasFiles(e)) return;
		e.preventDefault();
		dragging = false;
		if (!e.dataTransfer?.files.length || !input || !form) return;
		input.files = e.dataTransfer.files;
		send();
	}

	/** The upload is read as it's submitted, so the picker can be cleared straight after. */
	function send() {
		form?.requestSubmit();
		if (input) input.value = '';
	}
</script>

<!-- Bank downloads can be dropped anywhere on the page. -->
<svelte:window
	ondragover={(e) => {
		if (!hasFiles(e)) return;
		e.preventDefault();
		dragging = true;
	}}
	ondragleave={(e) => {
		if (!e.relatedTarget) dragging = false;
	}}
	ondrop={drop}
/>

<form
	method="POST"
	action={act('upload')}
	enctype="multipart/form-data"
	use:enhance={submit}
	bind:this={form}
>
	<label class="button">
		Import files
		<input
			bind:this={input}
			type="file"
			name="files"
			multiple
			accept=".ofx,.qfx,.qbo,.csv"
			onchange={send}
		/>
	</label>
</form>

{#if dragging}
	<div class="overlay" aria-hidden="true">
		<span>Drop to import{into ? ` into ${into}` : ''}</span>
	</div>
{/if}

<style>
	.button {
		display: inline-block;
		font: inherit;
		color: var(--text);
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 12px;
		cursor: pointer;
	}
	.button:hover {
		background: var(--surface-2);
	}
	.button input {
		display: none;
	}
	.overlay {
		position: fixed;
		inset: 0;
		z-index: 50;
		display: grid;
		place-items: center;
		pointer-events: none;
		background: color-mix(in srgb, var(--accent-soft) 85%, transparent);
		border: 3px dashed var(--accent);
	}
	.overlay span {
		font-size: 1.3rem;
		font-weight: 600;
		background: var(--surface);
		padding: 12px 20px;
		border-radius: var(--radius);
	}
</style>
