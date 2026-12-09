<script lang="ts">
	import { personSelect } from '$lib/actions.js';
	import { netIds } from '$lib/ui';

	type Person = { id: number; name: string; email?: string };
	let {
		name = undefined,
		members,
		selected = null,
		value = $bindable<string | undefined>(undefined),
		required = false,
		blank = undefined,
		id = undefined,
		label = undefined,
		onchange = undefined
	}: {
		name?: string;
		members: Person[];
		selected?: number | null;
		value?: string;
		required?: boolean;
		blank?: string;
		id?: string;
		label?: string;
		onchange?: (val: string) => void;
	} = $props();

	const netId = $derived(netIds(members));
	const current = $derived(value !== undefined ? value : selected != null ? String(selected) : '');
</script>

<select
	{name}
	{id}
	{required}
	aria-label={label}
	data-person
	value={current}
	use:personSelect
	onchange={(e) => {
		const next = e.currentTarget.value;
		if (value !== undefined) value = next;
		onchange?.(next);
	}}
>
	{#if blank !== undefined}<option value="">{blank}</option>{/if}
	{#each members as m}
		<option value={String(m.id)} selected={String(m.id) === current}>{m.name}{netId(m) ? ` (${netId(m)})` : ''}</option>
	{/each}
</select>
