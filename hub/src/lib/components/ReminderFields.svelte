<script lang="ts">
	import { URGENT_LABEL } from '$lib/tasks';
	import {
		buildReminderPreview,
		parseReminders,
		TASK_REMINDER_OPTIONS,
		type TaskReminderKey
	} from '$lib/task-reminders';

	let {
		due,
		dueTime = '',
		initialReminders = null,
		initialUrgent = false,
		today,
		nowMs,
		timeZone,
		mode = 'create'
	}: {
		due: string;
		dueTime?: string;
		initialReminders?: string | null;
		initialUrgent?: boolean;
		today: string;
		nowMs: number;
		timeZone: string;
		mode?: 'create' | 'edit';
	} = $props();

	const init = () => ({
		picked: [...parseReminders(initialReminders)],
		urgent: initialUrgent
	});
	let picked = $state<TaskReminderKey[]>(init().picked);
	let urgent = $state<boolean>(init().urgent);

	const preview = $derived(
		buildReminderPreview({
			due,
			dueTime,
			reminders: picked,
			urgent,
			today,
			nowMs,
			timeZone,
			mode
		})
	);

	const badgeText = $derived.by(() => {
		if (preview.activeCount === 0) return 'No emails';
		if (preview.ongoing) return `${preview.activeCount}+ emails`;
		return preview.activeCount === 1 ? '1 email max' : `${preview.activeCount} emails max`;
	});
</script>

<fieldset class="field wide">
	<legend class="label">Email reminders</legend>
	<input type="hidden" name="reminders_set" value="1" />
	<div class="chips">
		{#each TASK_REMINDER_OPTIONS as opt (opt.key)}
			<label>
				<input type="checkbox" name="remind" value={opt.key} bind:group={picked} />
				<span>{opt.label}</span>
			</label>
		{/each}
	</div>
	<label class="check remind-urgent">
		<input type="checkbox" name="urgent" value="1" bind:checked={urgent} />
		<span>{URGENT_LABEL}</span>
	</label>

	<!-- The schedule follows from the choices above, so it stays one line until someone wants the dates. -->
	<details class="remind-preview">
		<summary class="remind-preview-head">
			<span class="remind-preview-title">When emails will be sent</span>
			<span class="remind-preview-meta">
				<span class="remind-badge" class:empty={preview.activeCount === 0}>{badgeText}</span>
				<span class="muted">Central time · stops once done</span>
			</span>
		</summary>
		{#if preview.steps.length === 0}
			<p class="remind-empty muted">No automatic emails will be sent for this task. You can still send one manually from the task page.</p>
		{:else}
			<ol class="remind-steps">
				{#each preview.steps as step (step.id)}
					<li class="remind-step tone-{step.tone}" class:is-skipped={!!step.skipped}>
						<span class="remind-dot" aria-hidden="true"></span>
						<div class="remind-body">
							<div class="remind-row">
								<strong class="remind-when">{step.when}</strong>
								<span class="remind-label">{step.label}</span>
							</div>
							<span class="remind-detail">
								{#if step.skipped}{step.skipped}{:else}{step.detail}{/if}
							</span>
						</div>
					</li>
				{/each}
			</ol>
		{/if}
	</details>
</fieldset>
