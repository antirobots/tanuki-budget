<script lang="ts">
	import { act } from '#lib/forms.ts';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { formatMoney } from '#lib/money.ts';
	import type { BudgetGroup } from '#lib/server/budget/budget.ts';
	import IconField from './IconField.svelte';

	let {
		group: g,
		submit,
		onclose
	}: { group: BudgetGroup; submit: SubmitFunction; onclose: () => void } = $props();
</script>

<header class="panel-head">
	<span class="title">
		<IconField action={act('groupIcon')} fields={{ group: g.id }} icon={g.icon} {submit} />
		<h2>{g.name}</h2>
	</span>
	<button type="button" class="close" aria-label="Close" onclick={onclose}>×</button>
</header>

<section>
	<div class="line big">
		<span>Available</span><span class="num">{formatMoney(g.available)}</span>
	</div>
	<div class="line">
		<span>Assigned this month</span><span class="num">{formatMoney(g.assigned)}</span>
	</div>
	<div class="line"><span>Activity</span><span class="num">{formatMoney(g.activity)}</span></div>
</section>

<section>
	<h3>Group</h3>
	<form method="POST" action={act('groupSave')} use:enhance={submit} class="stack">
		<input type="hidden" name="group" value={g.id} />
		<label><span>Name</span><input name="name" value={g.name} required /></label>
		<button>Rename</button>
	</form>
	<div class="actions">
		<form method="POST" action={act('groupOrder')} use:enhance={submit}>
			<input type="hidden" name="group" value={g.id} />
			<button name="step" value="-1">↑ Up</button>
			<button name="step" value="1">↓ Down</button>
		</form>
		<form method="POST" action={act('groupHide')} use:enhance={submit}>
			<input type="hidden" name="group" value={g.id} />
			<button name="hidden" value="1">Hide group</button>
		</form>
	</div>
</section>

<section>
	<h3>Add a category</h3>
	<form method="POST" action={act('catAdd')} use:enhance={submit} class="stack">
		<input type="hidden" name="group" value={g.id} />
		<label><span>Name</span><input name="name" required /></label>
		<button>Add</button>
	</form>
</section>

<style>
	.title {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 8px;
	}
	.actions form {
		display: flex;
		gap: 6px;
	}
</style>
