<script lang="ts">
	import { surveyPath, responseHref } from '$lib/club-needs';
	import { addRow } from '$lib/actions.js';
	import Field from '$lib/components/Field.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import PeoplePicker from '$lib/components/PeoplePicker.svelte';
	import ReminderFields from '$lib/components/ReminderFields.svelte';
	import RepeatFields from '$lib/components/RepeatFields.svelte';
	import TeamSelect from '$lib/components/TeamSelect.svelte';
	import { canAssign, isExec } from '$lib/perm';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const v = $derived(data.viewer);
	const init = () => ({ due: data.due });
	let dueDate = $state(init().due);
	let dueTime = $state('');
	let unassignedTeam = $state(false);
	const teamOptions = $derived(canAssign(v) ? data.pickTeams : data.ownTeams);
</script>

<PageHead
	eyebrow="Tasks"
	title={data.survey ? `Assign ${data.surveyTitle}` : data.responseId ? 'Assign follow-up task' : 'New task'}
	sub={canAssign(v)
		? 'Give it to one person or a whole team. Choose which emails go out below, and track everyone’s progress on one task.'
		: 'Track something you committed to. Choose which reminder emails you want below.'}
/>
<form method="post" action="/tasks" class="card form-grid">
	{#if data.survey}
		<input type="hidden" name="survey" value="club-needs" />
		<p class="wide">Each assignee gets a <a href={surveyPath}>survey link</a>. Submitting their answers completes their task.</p>
	{:else if data.responseId}
		<input type="hidden" name="needs_response" value={data.responseId} />
		<p class="wide">Follow-up for <a href={responseHref(data.responseId)}>{data.responder}’s {data.surveyTitle} response</a>.</p>
	{/if}
	<div class="field wide">
		<span class="label">What needs to happen</span>
		<div class="action-rows" data-rows>
			<div class="task-row" data-row>
				<input name="title" value={data.survey ? `Complete the ${data.surveyTitle}` : ''} required maxlength={200} aria-label="Task" />
				<input type="date" name="due_date" required bind:value={dueDate} min={data.minDue} aria-label="Due date" />
				<input type="time" name="due_time" bind:value={dueTime} aria-label="Due time (optional)" />
			</div>
		</div>
		{#if !data.survey}<div>
			<button type="button" class="btn ghost small js-only" data-add-row use:addRow>+ Another task</button>
		</div>{/if}
		<span class="hint">Each line is its own task with its own due date and, if you want, a time (Central time). Everyone you pick gets every task, in one email.</span>
	</div>
	<Field label="Details" hint="Optional. Links, context, what “done” looks like. With several tasks, each one gets these details." wide>
		<textarea name="details" rows={4}></textarea>
	</Field>
	{#if !data.survey && teamOptions.length > 0}
		<label class="check wide">
			<input type="checkbox" name="unassigned_team" value="1" bind:checked={unassignedTeam} />
			Leave unassigned (general task for a team)
		</label>
	{/if}
	{#if unassignedTeam}
		<Field label="Team" hint="Anyone on this team can take or complete it." wide>
			<TeamSelect name="team" teams={teamOptions} selected={data.preTeam ?? teamOptions[0]?.id ?? null} />
		</Field>
	{:else}
		{#if canAssign(v)}
			<PeoplePicker
				label="Assign to"
				hint={`Tick a team to add everyone on it, then untick anyone who isn’t needed. Each person’s task goes under their team.${isExec(v) ? '' : ' You can assign people on the teams you lead.'}`}
				teams={data.pickTeams}
				pickedTeams={new Set(data.preTeam ? [data.preTeam] : [])}
				people={data.people}
				picked={data.picked}
				teamsOf={data.teamsOf}
				personName="assignee"
			/>
		{:else}
			<input type="hidden" name="assignee" value={String(v.id)} />
			<Field label="Team">
				<TeamSelect name="team" teams={data.ownTeams} selected={data.preTeam} blank="No team" />
			</Field>
		{/if}
		<RepeatFields days={0} until={null} />
		<ReminderFields due={dueDate} {dueTime} today={data.today} nowMs={data.nowMs} timeZone={data.timeZone} mode="create" />
	{/if}
	<div class="form-actions wide">
		<button class="btn primary">Create task</button>
		<a class="btn ghost" href="/tasks">Cancel</a>
	</div>
</form>
