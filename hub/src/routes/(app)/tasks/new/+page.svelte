<script lang="ts">
	import { surveyPath, responseHref } from '$lib/ui';
	import Field from '$lib/components/Field.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import PeoplePicker from '$lib/components/PeoplePicker.svelte';
	import ReminderFields from '$lib/components/ReminderFields.svelte';
	import WhenInput from '$lib/components/WhenInput.svelte';
	import { TASK_REPEATS } from '$lib/tasks';
	import { canAssign } from '$lib/perm';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const v = $derived(data.viewer);
	let rows = $state([{ title: '', due: '', time: '' }]);
	$effect(() => {
		if (!rows[0].due) rows[0].due = data.due;
		if (data.survey && !rows[0].title) rows[0].title = `Complete the ${data.surveyTitle}`;
	});
	let unassignedTeam = $state(false);
	let taskTeam = $state('');
	let pickedTeamCount = $state(0);
	$effect(() => {
		if (!taskTeam && data.preTeam) taskTeam = String(data.preTeam);
	});
	const teamOptions = $derived(canAssign(v) ? data.pickTeams : data.ownTeams);

	function onPeopleSync(e: Event) {
		const el = e.currentTarget as HTMLElement;
		const checked = [...el.querySelectorAll<HTMLInputElement>('.picker-teams input[type=checkbox]:checked')].map((i) => i.value).filter((x) => /^\d+$/.test(x));
		pickedTeamCount = checked.length;
		if (checked.length === 1 && (!taskTeam || taskTeam === 'none')) taskTeam = checked[0];
	}
</script>

<PageHead eyebrow="Tasks" title={data.survey ? `Assign ${data.surveyTitle}` : data.responseId ? 'Assign follow-up task' : 'New task'} />
<form method="post" action="/tasks?/create" class="card form-grid">
	{#if data.survey}
		<input type="hidden" name="survey" value="club-needs" />
		<p class="wide">Each assignee gets a <a href={surveyPath}>survey link</a>. Submitting completes their task.</p>
	{:else if data.responseId}
		<input type="hidden" name="needs_response" value={data.responseId} />
		<p class="wide">Follow-up for <a href={responseHref(data.responseId)}>{data.responder}’s {data.surveyTitle} response</a>.</p>
	{/if}
	<div class="field wide">
		<span class="label">Task</span>
		<div class="action-rows">
			{#each rows as row, i (i)}
				<div class="task-row">
					<input name="title" bind:value={row.title} required maxlength={200} placeholder="What needs to happen" aria-label="Task" />
					<WhenInput kind="date" name="due_date" required bind:value={row.due} min={data.minDue} label="Due date" />
					<WhenInput kind="time" name="due_time" bind:value={row.time} label="Due time" />
				</div>
			{/each}
		</div>
		{#if !data.survey}
			<div>
				<button type="button" class="btn ghost small" onclick={() => rows.push({ title: '', due: rows[rows.length - 1]?.due || data.due, time: '' })}>+ Another task</button>
			</div>
		{/if}
	</div>
	<Field label="Details" wide><textarea name="details" rows={3}></textarea></Field>
	{#if !data.survey && teamOptions.length > 0}
		<label class="check wide">
			<input type="checkbox" name="unassigned_team" value="1" bind:checked={unassignedTeam} />
			Leave unassigned (team task)
		</label>
	{/if}
	{#if unassignedTeam}
		<Field label="Team" wide>
			<select name="team">{#each teamOptions as t}<option value={String(t.id)} selected={t.id === (data.preTeam ?? teamOptions[0]?.id ?? null)}>{t.name}</option>{/each}</select>
		</Field>
	{:else}
		{#if canAssign(v)}
			<div class="wide" onchange={onPeopleSync}>
				<PeoplePicker
					label="Assign to"
					teams={data.pickTeams}
					pickedTeams={new Set(data.preTeam ? [data.preTeam] : [])}
					people={data.people}
					picked={data.picked}
					teamsOf={data.teamsOf}
					personName="assignee"
				/>
			</div>
		{:else}
			<input type="hidden" name="assignee" value={String(v.id)} />
		{/if}
		{#if !data.survey}
			<Field label="Team">
				<select name="task_team" bind:value={taskTeam} required={pickedTeamCount === 0}>
					<option value="">{pickedTeamCount > 0 ? 'Match selected team(s)' : 'Choose team…'}</option>
					{#each teamOptions as t}<option value={String(t.id)}>{t.name}</option>{/each}
					<option value="none">No team (personal / club-wide)</option>
				</select>
			</Field>
		{/if}
		<fieldset class="field"><legend class="label">Repeats</legend><div class="seg full">{#each TASK_REPEATS as [val, text]}<label><input type="radio" name="repeat" value={val} checked={val === '0'} /><span>{text}</span></label>{/each}</div></fieldset>
		<label class="field until"><span class="label">Until</span><WhenInput kind="date" name="repeat_until" value="" label="Repeat until" /></label>
		<ReminderFields due={rows[0]?.due ?? data.due} dueTime={rows[0]?.time ?? ''} today={data.today} nowMs={data.nowMs} timeZone={data.timeZone} mode="create" />
	{/if}
	<div class="form-actions wide">
		<button class="btn primary">Create task</button>
		<a class="btn ghost" href="/tasks">Cancel</a>
	</div>
</form>
