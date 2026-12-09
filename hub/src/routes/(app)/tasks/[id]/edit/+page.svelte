<script lang="ts">
	import Field from '$lib/components/Field.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import PeoplePicker from '$lib/components/PeoplePicker.svelte';
	import ReminderFields from '$lib/components/ReminderFields.svelte';
	import WhenInput from '$lib/components/WhenInput.svelte';
	import { repeatText, TASK_REPEATS } from '$lib/tasks';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const task = $derived(data.task);
	const init = () => ({ due: data.task.due_date, time: data.task.due_time });
	let dueDate = $state(init().due);
	let dueTime = $state(init().time);
</script>

<PageHead eyebrow="Edit task" title={task.title} />
<form method="post" action="/tasks/{task.id}?/save" class="card form-grid">
	<Field label="Title" wide>
		<input name="title" required maxlength={200} value={task.title} />
	</Field>
	<Field label="Details" wide>
		<textarea name="details" rows={5} value={task.details}></textarea>
	</Field>
	<PeoplePicker
		label="Assigned to"
		hint="Untick someone to take them off: their copy and its history are deleted."
		teams={data.pickTeams}
		pickedTeams={new Set()}
		people={data.people}
		picked={data.picked}
		teamsOf={data.teamsOf}
		personName="assignee"
	/>
	<Field label="Due date">
		<WhenInput kind="date" name="due_date" required bind:value={dueDate} label="Due date" />
	</Field>
	<Field label="Due time">
		<WhenInput kind="time" name="due_time" bind:value={dueTime} label="Due time" />
	</Field>
	<Field label="Team">
		<select name="team"><option value="">No team</option>{#each data.teamChoices as t}<option value={String(t.id)} selected={t.id === task.team_id}>{t.name}</option>{/each}</select>
	</Field>
	{#if task.repeated}
		{#if task.repeat_days > 0}<p class="hint wide">{`This repeats ${repeatText(task, data.today).replace(/^E/, 'e')}. The next one is already made, so change the repeat there.`}</p>{/if}
	{:else}
		<fieldset class="field"><legend class="label">Repeats</legend><div class="seg full">{#each TASK_REPEATS as [val, text]}<label><input type="radio" name="repeat" value={val} checked={val === String(task.repeat_days)} /><span>{text}</span></label>{/each}</div></fieldset>
		<label class="field until"><span class="label">Until</span><WhenInput kind="date" name="repeat_until" value={task.repeat_until ?? ''} label="Repeat until" /></label>
	{/if}
	<ReminderFields
		due={dueDate}
		{dueTime}
		initialReminders={task.reminders}
		initialUrgent={!!task.urgent}
		today={data.today}
		nowMs={data.nowMs}
		timeZone={data.timeZone}
		mode="edit"
	/>
	<div class="form-actions wide">
		<button class="btn primary">Save</button>
		<a class="btn ghost" href="/tasks/{task.id}">Cancel</a>
		<span class="spacer"></span>
		{#if task.status === 'open'}
			<button class="btn danger" formaction="/tasks/{task.id}?/status" name="status" value="dropped" data-confirm="Drop this task for everyone? Reminders stop and it’s marked as not happening."
				>Drop task</button
			>
		{/if}
		<input type="hidden" name="all" value="1" />
	</div>
</form>
