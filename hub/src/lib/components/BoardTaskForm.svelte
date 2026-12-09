<script lang="ts">
	import { peopleList } from '$lib/actions.js';
	import type { BoardTask } from '$lib/tasks';
	import type { RosterMember, Subteam } from '$lib/types';
	import { netIds } from '$lib/ui';
	import Field from './Field.svelte';
	import WhenInput from './WhenInput.svelte';

	let {
		action,
		due,
		members = undefined,
		subteams = undefined,
		assignedPeople,
		assignedSubteams,
		task = undefined,
		returnToBoard = false,
		returnPath = undefined
	}: {
		action: string;
		due: string;
		members?: Pick<RosterMember, 'id' | 'name' | 'email'>[];
		subteams?: Pick<Subteam, 'id' | 'name'>[];
		assignedPeople: Set<number>;
		assignedSubteams: Set<number>;
		task?: BoardTask;
		returnToBoard?: boolean;
		returnPath?: string;
	} = $props();
	const netId = $derived(netIds(members ?? []));
</script>

<form class="card stack" method="post" {action}>
	{#if task}<input type="hidden" name="version" value={task.version} />{/if}
	{#if !task}<input type="hidden" name="status" value="open" />{/if}
	{#if returnToBoard}<input type="hidden" name="return_to_board" value="1" />{/if}
	{#if returnPath}<input type="hidden" name="return_path" value={returnPath} />{/if}
	<Field label="Task"><input name="title" maxlength={200} required value={task?.title ?? ''} /></Field>
	<Field label="Details"><textarea name="details" rows={4} maxlength={10000} value={task?.details ?? ''}></textarea></Field>
	<Field label="Due date"><WhenInput kind="date" name="due" required value={task?.due_date ?? due} label="Due date" /></Field>
	{#if members}
		<fieldset>
			<legend>Assign to people</legend>
			<div class="selection-grid" data-pick-people use:peopleList>
				{#each members as m (m.id)}
					<label class="check">
						<input type="checkbox" name="person" value={m.id} checked={assignedPeople.has(m.id)} />
						{m.name}{#if netId(m)}<small class="netid"> {netId(m)}</small>{/if}
					</label>
				{/each}
			</div>
		</fieldset>
		{#if subteams?.length}
			<fieldset>
				<legend>Assign to subteams</legend>
				<div class="selection-grid">
					{#each subteams as s (s.id)}
						<label class="check">
							<input type="checkbox" name="subteam" value={s.id} checked={assignedSubteams.has(s.id)} />
							{s.name}
						</label>
					{/each}
				</div>
			</fieldset>
		{/if}
		<p class="hint">Optional. Leave everyone unticked for a general team task anyone on the team can take or complete.</p>
	{:else if !task}
		<label class="check">
			<input type="checkbox" name="unassigned" value="1" />
			Leave unassigned (general team task)
		</label>
	{/if}
	<div><button class="btn primary">{task ? 'Save task' : 'Create task'}</button></div>
</form>
