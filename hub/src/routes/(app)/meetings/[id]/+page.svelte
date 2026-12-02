<script lang="ts">
	import { onMount } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { addRow, allPresent, attendanceAutosave, backdropClose, opensDialog } from '$lib/actions.js';
	import AttendanceHistory from '$lib/components/AttendanceHistory.svelte';
	import BoardTaskList from '$lib/components/BoardTaskList.svelte';
	import CheckIn from '$lib/components/CheckIn.svelte';
	import Empty from '$lib/components/Empty.svelte';
	import Field from '$lib/components/Field.svelte';
	import MeetingAgenda from '$lib/components/MeetingAgenda.svelte';
	import MeetingCall, { type CallPeerSummary } from '$lib/components/MeetingCall.svelte';
	import MeetingFiles from '$lib/components/MeetingFiles.svelte';
	import Markdown from '$lib/components/Markdown.svelte';
	import MemberSelect from '$lib/components/MemberSelect.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import PersonName from '$lib/components/PersonName.svelte';
	import PostButton from '$lib/components/PostButton.svelte';
	import TaskList from '$lib/components/TaskList.svelte';
	import { formatDate, formatTimeRange, formatTimestamp } from '$lib/dates';
	import { meetingTeams, teamNames } from '$lib/meeting-teams';
	import { attendanceLabel, STATUSES } from '$lib/meetings';
	import { netIds } from '$lib/ui';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const v = $derived(data.viewer);
	const m = $derived(data.m);
	const today = $derived(data.today);
	const roster = $derived(data.roster);
	const marked = $derived(roster.filter((r) => r.status));
	const present = $derived(marked.filter((r) => r.status === 'present' || r.status === 'late').length);
	const joint = $derived(m.kind === 'meeting' && meetingTeams(m).length > 1);
	const netId = $derived(netIds(roster));
	const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
	// Everyone who came should leave with a task from the meeting.
	const here = $derived(roster.filter((r) => (r.status === 'present' || r.status === 'late') && !data.actions.some((t) => t.assignee_id === r.id)));
	const actionPeople = $derived(roster.length ? roster : data.people);
	const hasBeforeAside = $derived(
		data.unassignedTasks.length > 0 ||
			(data.toRemind > 0 && (data.reminded || data.remindAhead.length > 0)) ||
			data.mayUpdate ||
			data.noUpdate.length > 0 ||
			data.updates.length > 0
	);

	const TABS = [
		['meeting', 'meeting-tab', 'meeting-main-panel', 'Meeting'],
		['attendance', 'attendance-tab', 'meeting-attendance-panel', 'Attendance'],
		['library', 'library-tab', 'meeting-library-panel', 'Library']
	] as const;
	type View = (typeof TABS)[number][0];
	let view = $derived<View>(data.selectedView);
	let callOpen = $state(false);
	let callPeers = $state<CallPeerSummary[]>([]);
	let callCount = $state(0);
	$effect(() => {
		callPeers = data.callPeers ?? [];
		callCount = callPeers.length;
		if (data.autoJoin) callOpen = true;
	});
	let tabList: HTMLElement;
	function select(next: View, e?: MouseEvent) {
		if (e && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) return;
		e?.preventDefault();
		view = next;
		const url = new URL(page.url);
		if (next === 'meeting') url.searchParams.delete('view');
		else url.searchParams.set('view', next);
		url.hash = '';
		replaceState(url, page.state);
	}
	function key(e: KeyboardEvent, index: number) {
		const next = e.key === 'ArrowRight' ? index + 1 : e.key === 'ArrowLeft' ? index - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : null;
		if (next === null) return;
		e.preventDefault();
		const i = (next + TABS.length) % TABS.length;
		select(TABS[i][0]);
		tabList.querySelectorAll<HTMLElement>('[role="tab"]')[i]?.focus();
	}
	onMount(() => {
		const reveal = () => {
			const target = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
			const panel = target && target.closest('[role="tabpanel"]');
			const tab = panel && TABS.find((t) => t[2] === panel.id);
			if (!tab || !target) return;
			view = tab[0];
			requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
		};
		reveal();
		window.addEventListener('hashchange', reveal);
		const poll = setInterval(async () => {
			if (callOpen || document.hidden) return;
			try {
				const res = await fetch(`/meetings/${m.id}/call`, { headers: { accept: 'application/json' } });
				if (res.ok) {
					const body = (await res.json()) as { count: number; peers: CallPeerSummary[] };
					callPeers = body.peers ?? [];
					callCount = body.count ?? callPeers.length;
				}
			} catch {
				// Ignore transient network errors.
			}
		}, 15000);
		return () => {
			window.removeEventListener('hashchange', reveal);
			clearInterval(poll);
		};
	});
</script>

<PageHead
	eyebrow="{m.all_leads ? 'Leads and execs' : m.kind === 'event' ? 'Club event' : joint ? 'Joint meeting' : m.team_kind === 'exec' ? 'Exec meeting' : 'Project meeting'}{m.all_leads ? '' : ` · ${teamNames(m)}`}"
	title={m.title}
>
	{#snippet sub()}
		{formatDate(m.date, today)}{#if m.time}{`, ${formatTimeRange(m.time, m.end_time)}`}{/if}{#if m.location}{` · ${m.location}`}{/if}{#if m.host_id && m.host_name}{' · Hosted by '}<a href="/people/{m.host_id}">{m.host_name}</a>{:else}{' · No host yet'}{/if}{#if m.all_leads}{' · '}<a href="/teams/all-leads">All Leads</a>{:else if meetingTeams(m).length}{' · '}{#each meetingTeams(m) as t, i}{#if i}, {/if}<a href="/teams/{t.id}">{t.name}</a>{/each}{/if}
	{/snippet}
	{#snippet actions()}
		{#if !callOpen}
			<button type="button" class="btn primary call-join-btn" onclick={() => (callOpen = true)}>
				{#if callCount > 0}<span class="call-join-dot" aria-hidden="true"></span>Join call ({callCount}){:else}Join call{/if}
			</button>
		{/if}
		{#if data.editable}
			{#if m.date >= today}<PostButton
					action="/meetings/{m.id}/announce"
					label="Email everyone"
					confirm="Email everyone on it ({people(data.toRemind)}) about this meeting{data.seriesLeft ? ' and its repeats' : ''} now?"
				/>{/if}
			<a class="btn" href="/meetings/{m.id}/edit">Edit</a>
		{/if}
	{/snippet}
</PageHead>

<MeetingCall
	meetingId={m.id}
	meetingTitle={m.title}
	viewerName={v.name}
	initialPeers={callPeers}
	bind:open={callOpen}
	onCountChange={(n) => (callCount = n)}
/>

{#if data.canCheckIn}
	<CheckIn id={m.id} status={data.myStatus} back={view === 'meeting' ? `/meetings/${m.id}` : `/meetings/${m.id}?view=${view}`} />
{/if}

<div data-meeting-tabs>
	<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
	<nav class="seg meeting-tabs" role="tablist" aria-label="Meeting views" bind:this={tabList}>
		{#each TABS as [value, tabId, panel, label], i}
			<a
				id={tabId}
				role="tab"
				aria-controls={panel}
				aria-selected={view === value}
				tabindex={view === value ? 0 : -1}
				href={value === 'meeting' ? `/meetings/${m.id}` : `/meetings/${m.id}?view=${value}`}
				onclick={(e) => select(value, e)}
				onkeydown={(e) => key(e, i)}>{label}</a
			>
		{/each}
	</nav>

	<div id="meeting-main-panel" class="meeting-tab-panel meeting-unified" role="tabpanel" aria-labelledby="meeting-tab" hidden={view !== 'meeting'}>
		<!-- The page runs top to bottom in the order a meeting does. The phase is said once, here: it
		     changes what the cards below put first, and locks nothing. The agenda and the notes are
		     edited in place, so nothing here goes away while someone is typing. -->
		{#if !data.ended}
			<div class="phase-header">
				<span class="phase-badge" class:phase-before-badge={!data.started} class:phase-during-badge={data.started}
					>{data.started ? 'During the meeting' : 'Before the meeting'}</span
				>
				<span class="phase-rule" aria-hidden="true"></span>
			</div>
		{/if}

		{#key m.id}
			<div class:grid-2={hasBeforeAside} class:wide-left={hasBeforeAside}>
				<div class="stack">
					<!-- One unified agenda & notes block with Before / During meeting mode toggle. -->
					<MeetingAgenda {m} content={data.content} revisions={data.summary} started={data.started} zone={data.zone} />
				</div>
				{#if hasBeforeAside}
					<aside class="stack">
						{#if data.unassignedTasks.length > 0}
							<div class="stack" style="gap: 10px;">
								<h2 class="section-title" style="margin: 0;">
									Unassigned team tasks <span class="count">{data.unassignedTasks.length}</span>
								</h2>
								<BoardTaskList tasks={data.unassignedTasks} viewer={v} {today} back="/meetings/{m.id}" team={meetingTeams(m).length > 1} />
							</div>
						{/if}
						{#if data.toRemind > 0 && (data.reminded || data.remindAhead.length > 0)}
							<p class="hint reminder-note" style="margin: 0;">
								{data.remindAhead.length
									? `Reminder email${data.remindAhead.length > 1 ? 's go' : ' goes'} to ${people(data.toRemind)} on ${data.remindAhead.map((t) => formatTimestamp(new Date(t).toISOString(), data.zone)).join(' and ')}.`
									: `Reminder emailed to ${people(data.toRemind)}.`}
								<a href="/meetings/{m.id}/reminder" target="_blank">Preview</a>
							</p>
						{/if}
						{#if data.mayUpdate || data.noUpdate.length || data.updates.length}
							<div class="stack" style="gap: 10px;">
								<h2 class="section-title" id="updates" style="margin: 0;">Written updates</h2>
								{#if data.mayUpdate}
									{@const mine = data.updates.find((u) => u.member_id === v.id)}
									<form method="post" action="/meetings/{m.id}/update" class="card stack">
										<Field label="Your update" hint="What you've actually done since last time, and your blockers.">
											<textarea name="body" rows={3} maxlength={2000} value={mine?.body ?? ''}></textarea>
										</Field>
										<div><button class="btn primary">Save update</button></div>
									</form>
								{/if}
								{#each data.updates as u (u.member_id)}
									<div class="card update">
										<p class="update-who"><a href="/people/{u.member_id}">{u.name}</a></p>
										<Markdown text={u.body} />
									</div>
								{:else}
									{#if !data.mayUpdate}<p class="hint" style="margin: 0;">No updates.</p>{/if}
								{/each}
								{#if data.noUpdate.length}<p class="hint" style="margin: 0;">No update yet: {data.noUpdate.join(', ')}</p>{/if}
							</div>
						{/if}
					</aside>
				{/if}
			</div>
		{/key}

		<!-- Action items come out of the meeting, so before it starts an empty list stays folded. -->
		<details class="actions-panel" id="actions" open={data.started || data.actions.length > 0}>
			<summary class="actions-head">
				<div class="actions-title-row">
					<span class="actions-icon" aria-hidden="true">→</span>
					<h3 class="actions-title" id="actions-title">Action items</h3>
				</div>
				{#if data.actions.length}
					<span class="actions-count">{data.actions.filter((t) => t.status === 'done').length}/{data.actions.length} done</span>
				{/if}
			</summary>
			<div class="actions-body">
				{#if data.actions.length > 0}
					<TaskList tasks={data.actions} {today} viewer={v} show={['assignee']} back="/meetings/{m.id}#actions" />
				{:else if !data.editable}
					<p class="hint" style="margin: 0;">No action items yet.</p>
				{/if}
				{#if data.editable}
					<form method="post" action="/meetings/{m.id}/actions" class="action-form" class:actions-add-box={data.actions.length > 0}>
						<div class="action-rows" data-rows>
							<div class="action-row" data-row>
								<input name="title" placeholder="What needs to happen" maxlength={200} aria-label="Action item" />
								<MemberSelect name="assignee" members={actionPeople} blank="Who" />
								<input type="date" name="due" value={data.defaultDue} aria-label="Due date" />
							</div>
						</div>
						<div class="form-actions">
							<button type="button" class="btn ghost" use:addRow>+ Another</button>
							<button class="btn primary">Add action items</button>
						</div>
					</form>
					{#if here.length}
						<p class="hint" style="margin: 0;">
							Here without an action item: {#each here as r, i}{#if i}, {/if}<a href="/people/{r.id}">{r.name}</a>{/each}
						</p>
					{/if}
				{/if}
			</div>
		</details>

		<!-- PAST MEETINGS -->
		{#if data.pastSeries.length > 0}
			<section class="past-series stack">
				<h2 class="section-title">Past agendas & notes</h2>
				{#each data.pastSeries as pm (pm.id)}
					<details class="card disclose">
						<summary>
							<span>{formatDate(pm.date, today)} · {pm.title}</span>
						</summary>
						<div class="stack past-body">
							{#if pm.agenda}
								<div>
									<p class="eyebrow" style="margin: 0 0 6px;">Agenda</p>
									<Markdown text={pm.agenda} />
								</div>
							{/if}
							{#if pm.notes}
								<div>
									<p class="eyebrow" style="margin: 0 0 6px;">Notes</p>
									<Markdown text={pm.notes} />
								</div>
							{/if}
							{#if !pm.agenda && !pm.notes}
								<p class="hint" style="margin: 0;">No agenda or notes recorded.</p>
							{/if}
							<div><a class="link-btn small" href="/meetings/{pm.id}">Open meeting →</a></div>
						</div>
					</details>
				{/each}
			</section>
		{/if}
	</div>

	<div id="meeting-attendance-panel" class="meeting-tab-panel" role="tabpanel" aria-labelledby="attendance-tab" hidden={view !== 'attendance'}>
		<h2 class="section-title attendance-heading">
			Attendance <span class="muted">{marked.length ? `${present}/${marked.length} present` : ''}</span>
			{#if data.canTakeAttendance && roster.length > 0}<button type="button" class="link-btn" form="meeting-attendance" use:allPresent>Mark everyone present</button>{/if}
		</h2>
		{#if data.canTakeAttendance}
			<form id="meeting-attendance" method="post" action="/meetings/{m.id}/attendance" class="card attendance" use:attendanceAutosave>
				{#if roster.length}
					{#each roster as r (r.id)}
						<div class="att-row" role="radiogroup" aria-label={r.name}>
							<span><PersonName p={r} {netId} /></span>
							<div class="seg">
								{#each STATUSES as [value, label]}
									<label>
										<input type="radio" name="att_{r.id}" {value} checked={r.status === value} />
										<span>{label}</span>
									</label>
								{/each}
							</div>
						</div>
					{/each}
				{:else}
					<Empty>No one is on this team yet. Add people below, or add team members on the Teams page.</Empty>
				{/if}
				<p class="hint" data-attendance-status role="status" aria-live="polite"></p>
				<noscript><button class="btn primary">Save attendance</button></noscript>
			</form>
		{:else if marked.length}
			<p class="hint" style="margin: 0 0 10px;">Only the meeting host can take attendance.</p>
			<ul class="att-list">
				{#each marked as r (r.id)}
					<li>
						<a href="/people/{r.id}">{r.name}</a>
						<span class="pill att-{r.status}">{attendanceLabel(r.status!, r.self_report)}</span>
					</li>
				{/each}
			</ul>
		{:else}
			<Empty>Attendance not taken. Only the meeting host can take attendance.</Empty>
		{/if}
		{#if data.canTakeAttendance}
			<div class="attendance-add">
				<button
					type="button"
					class="icon-btn agenda-add-button"
					aria-label="Add someone to attendance"
					title="Add someone to attendance"
					aria-haspopup="dialog"
					aria-controls="attendance-add-dialog"
					data-members-dialog="attendance-add-dialog"
					use:opensDialog={'attendance-add-dialog'}>+</button
				>
			</div>
			<dialog id="attendance-add-dialog" class="members-dialog" aria-labelledby="attendance-add-title" use:backdropClose>
				<div class="members-dialog-content stack">
					<header>
						<h2 id="attendance-add-title">Add someone</h2>
						<form method="dialog"><button class="icon-btn" aria-label="Close">×</button></form>
					</header>
					{#if data.others.length}
						<form method="post" action="/meetings/{m.id}/attendance" class="stack">
							<Field label="Person"><MemberSelect name="add" members={data.others} blank="Choose a person" required /></Field>
							<div><button class="btn primary">Add</button></div>
						</form>
					{:else}
						<p class="hint">Everyone is already listed.</p>
					{/if}
				</div>
			</dialog>
		{/if}
		<AttendanceHistory {roster} {...data.attendance} />
	</div>

	<div id="meeting-library-panel" class="meeting-tab-panel" role="tabpanel" aria-labelledby="library-tab" hidden={view !== 'library'}>
		<MeetingFiles {m} viewer={v} content={data.content} zone={data.zone} />
	</div>
</div>

<style>
	.meeting-unified {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}
	/* The flex layout above would otherwise show this panel under the other two tabs as well. */
	.meeting-unified[hidden] {
		display: none;
	}
	.phase-header {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.phase-badge {
		font-size: 0.74rem;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		padding: 4px 10px;
		border-radius: 999px;
		white-space: nowrap;
	}
	.phase-before-badge {
		background: color-mix(in srgb, var(--surface) 90%, var(--ink));
		color: var(--muted);
		border: 1px solid var(--line);
	}
	.phase-during-badge {
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--accent);
		border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent);
	}
	.phase-rule {
		flex: 1;
		height: 1px;
		background: var(--line);
	}
	.actions-panel {
		background: color-mix(in srgb, var(--surface) 75%, var(--bg));
		border: 1px solid var(--line);
		border-left: 3px solid #22c55e;
		border-radius: 14px;
		padding: 16px 18px;
	}
	.actions-head {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.actions-head::after {
		content: '';
		flex: none;
		width: 7px;
		height: 7px;
		margin: -4px 4px 0 0;
		border: solid var(--muted);
		border-width: 0 1.5px 1.5px 0;
		transform: rotate(45deg);
		transition: transform 0.15s;
	}
	.actions-panel[open] > .actions-head {
		padding-bottom: 8px;
		border-bottom: 1px solid var(--line);
	}
	.actions-panel[open] > .actions-head::after {
		margin-top: 4px;
		transform: rotate(225deg);
	}
	.actions-body {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding-top: 12px;
	}
	.actions-title-row {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-right: auto;
	}
	.actions-icon {
		width: 22px;
		height: 22px;
		border-radius: 999px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.8rem;
		font-weight: 700;
		background: rgba(34, 197, 94, 0.16);
		color: #22c55e;
	}
	.actions-title {
		margin: 0;
		font-size: 0.98rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}
	.actions-count {
		font-size: 0.8rem;
		font-variant-numeric: tabular-nums;
		color: var(--muted);
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--bg);
		border: 1px solid var(--line);
	}
	.actions-add-box {
		padding-top: 10px;
		border-top: 1px solid var(--line);
		margin: 0;
	}
	.call-join-btn {
		display: inline-flex;
		align-items: center;
		gap: 7px;
	}
	.call-join-dot {
		width: 8px;
		height: 8px;
		border-radius: 999px;
		background: #4ade80;
		box-shadow: 0 0 0 3px rgba(74, 222, 128, 0.25);
	}
</style>
