<script lang="ts">
	import { backdropClose, meetingTimes, reasonBox } from '$lib/actions.js';
	import { addDays, isTime } from '$lib/dates';
	import { isAllLeadTitle, MAX_REPEATS, meetingTeams, REPEATS } from '$lib/meetings';
	import { canRunBusiness, isExec } from '$lib/perm';
	import type { MeetingKind, MeetingRow, Viewer } from '$lib/types';
	import Field from './Field.svelte';
	import MemberSelect from './MemberSelect.svelte';
	import PeoplePicker from './PeoplePicker.svelte';
	import WhenInput from './WhenInput.svelte';

	type Person = { id: number; name: string; email: string };
	let {
		v, teamList, people, picked, teamsOf, m = undefined, kind, action, today, later = 0, every = 7, last = undefined, defaultAllLeads = false, defaultTeamId = null
	}: {
		v: Viewer;
		teamList: { id: number; name: string }[];
		people: Person[];
		picked: Set<number>;
		teamsOf: Map<number, number[]>;
		m?: MeetingRow;
		kind: MeetingKind;
		action: string;
		today: string;
		later?: number;
		every?: number;
		last?: string;
		defaultAllLeads?: boolean;
		defaultTeamId?: number | null;
	} = $props();

	let meetingTitle = $derived(m?.title ?? '');
	let leadsOnly = $derived(m ? !!m.all_leads : defaultAllLeads);
	let publishWebsite = $derived(!!m?.publish_website);
	const allLeads = $derived(leadsOnly || isAllLeadTitle(meetingTitle));
	const until = $derived(last ?? addDays(m?.date ?? today, 63));
	const club = $derived((m?.kind ?? kind) === 'event');
	const pickedTeams = $derived(new Set(club ? [] : m ? meetingTeams(m).map((t) => t.id) : [defaultTeamId ?? teamList[0]?.id].filter((x): x is number => x != null)));

	let cancelDialog = $state<HTMLDialogElement | null>(null);
	let cancelInput = $state<HTMLInputElement | null>(null);
	let cancelFollowing = $state(false);
	let cancelReason = $state('');

	function openCancel(following: boolean) {
		cancelFollowing = following;
		cancelDialog?.showModal();
		queueMicrotask(() => cancelInput?.focus());
	}
</script>

<form method="post" {action} class="card form-grid" use:meetingTimes>
	<label class="check wide"><input type="checkbox" name="all_leads" value="1" bind:checked={leadsOnly} /> All leads and execs</label>
	{#if !allLeads}
		<PeoplePicker label="Who’s it for" teams={teamList} {club} {pickedTeams} {people} {picked} {teamsOf} personName="person" />
	{/if}
	<Field label="Title" wide>
		<input name="title" required maxlength={200} bind:value={meetingTitle} placeholder={kind === 'event' ? 'General meeting' : 'Weekly standup'} />
	</Field>
	<div class="field">
		<span class="label">Hosts</span>
		<MemberSelect name="host" members={people} selected={m ? m.host_id : v.id} blank="No host" label="Host" />
		<MemberSelect name="cohost" members={people} selected={m?.cohost_id ?? null} blank="No co-host" label="Second host" />
	</div>
	<Field label="Date">
		<WhenInput kind="date" name="date" required value={m?.date ?? today} label="Date" />
	</Field>
	<div class="field">
		<span class="label">Time</span>
		<div class="time-range">
			<WhenInput kind="time" name="time" label="Starts" value={isTime(m?.time ?? '') ? m!.time : ''} />
			<span>to</span>
			<WhenInput kind="time" name="end_time" label="Ends" value={isTime(m?.end_time ?? '') ? m!.end_time : ''} />
		</div>
	</div>
	{#if later > 0}
		<fieldset class="field">
			<legend class="label">Change</legend>
			<div class="seg full">
				<label><input type="radio" name="series" value="1" checked /><span>This + {later} later</span></label>
				<label><input type="radio" name="series" value="0" /><span>Only this one</span></label>
			</div>
		</fieldset>
	{/if}
	<fieldset class="field">
		<legend class="label">Repeats</legend>
		<div class="seg full">
			{#each (later > 0 ? REPEATS.slice(1) : REPEATS) as [val, text]}
				<label><input type="radio" name="repeat" value={val} checked={val === (later > 0 ? String(every) : '0')} /><span>{text}</span></label>
			{/each}
		</div>
	</fieldset>
	<label class="field until">
		<span class="label">Until</span>
		<WhenInput kind="date" name="until" value={until} label="Repeat until" />
		<input type="hidden" name="until_was" value={until} />
		<span class="hint">Max {MAX_REPEATS} dates</span>
	</label>
	<Field label="Location">
		<input name="location" maxlength={200} value={m?.location ?? ''} placeholder="Room, Discord, or link" />
	</Field>
	{#if canRunBusiness(v)}
		<div class="field wide">
			<label class="check"><input type="checkbox" name="publish_website" value="1" bind:checked={publishWebsite} /> Show on public website (/events/)</label>
		</div>
		{#if publishWebsite}
			<Field label="Public event description" wide>
				<input name="public_summary" maxlength={500} value={m?.public_summary ?? ''} />
			</Field>
		{/if}
	{/if}
	{#if !m}
		<Field label="Agenda" wide><textarea name="agenda" rows={4}></textarea></Field>
	{/if}
	<div class="field wide">
		<label class="check"><input type="checkbox" name="notify" value="1" checked /> {m ? 'Email attendees about change' : 'Email attendees now'}</label>
	</div>
	{#if m && m.date >= today}
		<label class="field wide" data-reason hidden use:reasonBox>
			<span class="label">Reason</span>
			<input name="reason" maxlength={300} />
		</label>
	{/if}
	<div class="form-actions wide">
		<button class="btn primary">{m ? 'Save' : 'Create'}</button>
		<a class="btn ghost" href={m ? `/meetings/${m.id}` : '/meetings'}>Back</a>
		{#if m && (isExec(v) || m.created_by === v.id)}
			<span class="spacer"></span>
			{#if later > 0}
				<button type="button" class="btn danger" onclick={() => openCancel(true)}>Cancel this and later</button>
			{/if}
			{#if m.date >= today}
				<button type="button" class="btn danger" onclick={() => openCancel(false)}>Cancel meeting</button>
			{:else}
				<button class="btn danger" formaction="/meetings/{m.id}?/delete&following=0" formnovalidate data-confirm="Delete this past meeting and its attendance?">Delete</button>
			{/if}
		{/if}
	</div>
</form>

{#if m && (isExec(v) || m.created_by === v.id) && (m.date >= today || later > 0)}
	<dialog bind:this={cancelDialog} id="cancel-meeting-dialog" class="members-dialog" aria-labelledby="cancel-meeting-title" use:backdropClose>
		<div class="members-dialog-content stack">
			<header>
				<h2 id="cancel-meeting-title">{cancelFollowing ? `Cancel this and ${later} later` : 'Cancel meeting'}</h2>
				<button type="button" class="btn small" onclick={() => cancelDialog?.close()}>Close</button>
			</header>
			<form method="post" action="/meetings/{m.id}?/delete" class="stack">
				<input type="hidden" name="following" value={cancelFollowing ? '1' : '0'} />
				<Field label="Reason">
					<input bind:this={cancelInput} name="reason" required maxlength={300} bind:value={cancelReason} />
				</Field>
				<p class="hint" style="margin: 0;">Attendees will be emailed.</p>
				<div class="form-actions">
					<button class="btn danger">{cancelFollowing ? `Cancel ${later + 1} meetings` : 'Cancel meeting'}</button>
					<button type="button" class="btn ghost" onclick={() => cancelDialog?.close()}>Keep</button>
				</div>
			</form>
		</div>
	</dialog>
{/if}
