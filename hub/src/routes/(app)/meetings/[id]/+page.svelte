<script lang="ts">
	import { onMount } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { addRow, allPresent, attendanceAutosave, backdropClose, opensDialog } from '$lib/actions.js';
	import AttendanceHistory from '$lib/components/AttendanceHistory.svelte';
	import Backlinks from '$lib/components/Backlinks.svelte';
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
	import { formatVoteSummary, scopeLabel, statusLabel } from '$lib/decisions';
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
	const actionPeople = $derived.by(() => {
		const seen = new Set<number>();
		const out: { id: number; name: string }[] = [];
		for (const p of [...roster, ...data.people]) {
			if (seen.has(p.id)) continue;
			seen.add(p.id);
			out.push({ id: p.id, name: p.name });
		}
		return out;
	});
	const hasBeforeAside = $derived(data.unassignedTasks.length > 0);

	const TABS = [
		['meeting', 'meeting-tab', 'meeting-main-panel', 'Meeting'],
		['attendance', 'attendance-tab', 'meeting-attendance-panel', 'Attendance'],
		['library', 'library-tab', 'meeting-library-panel', 'Files']
	] as const;
	type View = (typeof TABS)[number][0];
	let view = $derived<View>(data.selectedView);
	let presenting = $state(false);
	let presentSize = $state(1.3);
	let agendaRef = $state<MeetingAgenda | null>(null);
	let callOpen = $state(false);

	function exitPresent() {
		agendaRef?.flushBeforeExit();
		presenting = false;
	}

	function onPresentKey(e: KeyboardEvent) {
		if (!presenting) return;
		const target = e.target as HTMLElement | null;
		const tag = target?.tagName;
		const inInput =
			tag === 'TEXTAREA' ||
			tag === 'INPUT' ||
			tag === 'SELECT' ||
			!!target?.isContentEditable ||
			!!target?.closest('[contenteditable="true"]');
		if (e.key === 'Escape' && !inInput) {
			if (document.querySelector('.slash-palette') || document.querySelector('.inline-composer')) return;
			exitPresent();
			return;
		}
		if (inInput) return;
		if (e.key === '+' || e.key === '=') presentSize = Math.min(2.2, Number((presentSize + 0.15).toFixed(2)));
		else if (e.key === '-') presentSize = Math.max(1.0, Number((presentSize - 0.15).toFixed(2)));
	}
	let callPeers = $state<CallPeerSummary[]>([]);
	let callCount = $state(0);
	$effect(() => {
		// Read from the page's data only: reading callPeers back here would make this effect depend
		// on what it just wrote and run forever.
		const peers = data.callPeers ?? [];
		callPeers = peers;
		callCount = peers.length;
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

<!-- The teams are named once, as links in the line under the title. A missing host is only said to someone who can set one. -->
<PageHead eyebrow={m.all_leads ? 'Leads and execs' : m.kind === 'event' ? 'Club event' : joint ? 'Joint meeting' : ''} title={m.title}>
	{#snippet sub()}
		{formatDate(m.date, today)}{#if m.time}{`, ${formatTimeRange(m.time, m.end_time)}`}{/if}{#if m.location}{` · ${m.location}`}{/if}{#if m.host_id && m.host_name}{' · Hosted by '}<a href="/people/{m.host_id}">{m.host_name}</a>{:else if data.editable}{' · No host yet'}{/if}{#if m.all_leads}{' · '}<a href="/teams/all-leads">All Leads</a>{:else if meetingTeams(m).length}{' · '}{#each meetingTeams(m) as t, i}{#if i}, {/if}<a href="/teams/{t.id}">{t.name}</a>{/each}{/if}
	{/snippet}
	{#snippet actions()}
		{#if !callOpen && (!data.ended || callCount > 0)}
			<button type="button" class="btn call-join-btn" class:primary={data.started || callCount > 0} onclick={() => (callOpen = true)}>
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

<svelte:window onkeydown={onPresentKey} />

<div data-meeting-tabs class:is-presenting={presenting}>
	{#if presenting}
		<header class="present-bar">
			<div class="present-meta">
				<strong>{m.title}</strong>
				<span class="muted">
					{formatDate(m.date, today)}{#if m.time}{`, ${formatTimeRange(m.time, m.end_time)}`}{/if}
				</span>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
			<nav class="seg meeting-tabs present-tabs" role="tablist" aria-label="Meeting views" bind:this={tabList}>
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
			<div class="present-controls">
				<button type="button" class="btn small ghost" onclick={() => (presentSize = Math.max(1.0, Number((presentSize - 0.15).toFixed(2))))} aria-label="Smaller text">A−</button>
				<button type="button" class="btn small ghost" onclick={() => (presentSize = Math.min(2.2, Number((presentSize + 0.15).toFixed(2))))} aria-label="Larger text">A+</button>
				<button type="button" class="btn small" onclick={exitPresent}>Exit</button>
			</div>
		</header>
	{:else}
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
	{/if}

	<div class:present-stage={presenting}>
	<div id="meeting-main-panel" class="meeting-tab-panel meeting-unified" role="tabpanel" aria-labelledby="meeting-tab" hidden={view !== 'meeting'}>
		{#key m.id}
			<div class:grid-2={hasBeforeAside && !presenting} class:wide-left={hasBeforeAside && !presenting}>
				<div class="stack">
					<!-- One unified agenda & notes block with Before / During meeting mode toggle and submitted updates on top. -->
					<MeetingAgenda
						bind:this={agendaRef}
						bind:presenting
						{presentSize}
						{m}
						content={data.content}
						revisions={data.summary}
						updates={data.updates}
						started={data.started}
						ended={data.ended}
						zone={data.zone}
						viewerId={v.id}
						canEditUpdates={data.editable}
						mayWriteUpdate={data.mayUpdate}
						requestsUpdates={data.requestsUpdates}
						{roster}
						{actionPeople}
						defaultDue={data.defaultDue}
						liveState={data.liveState}
					/>
				</div>
				{#if hasBeforeAside && !presenting}
					<aside class="stack">
						{#if data.unassignedTasks.length > 0}
							<div class="stack" style="gap: 10px;">
								<h2 class="section-title" style="margin: 0;">
									Unassigned team tasks <span class="count">{data.unassignedTasks.length}</span>
								</h2>
								<BoardTaskList tasks={data.unassignedTasks} viewer={v} {today} back="/meetings/{m.id}" team={meetingTeams(m).length > 1} />
							</div>
						{/if}
					</aside>
				{/if}
			</div>
		{/key}

		{#if data.actions.length > 0 || data.editable}
			<details class="actions-panel" id="actions" open={data.actions.length > 0 || !presenting}>
				<summary class="actions-head">
					<span class="actions-title-row">
						<span class="actions-icon" aria-hidden="true">✓</span>
						<h2 class="actions-title">Action items</h2>
						<span class="actions-count">{data.actions.length}</span>
					</span>
				</summary>
				<div class="actions-body">
					{#if data.actions.length > 0}
						<TaskList tasks={data.actions} {today} viewer={v} show={['assignee', 'team']} back="/meetings/{m.id}#actions" />
					{:else}
						<p class="hint" style="margin: 0;">No action items assigned yet — assign one below or type <code>/task</code> in the agenda.</p>
					{/if}
					{#if data.editable && actionPeople.length > 0}
						<form method="post" action="/meetings/{m.id}/actions" class="actions-add-box quick-action-row">
							<input type="text" name="title" maxlength="200" required placeholder="Assign action item (e.g. Set up Hive PR branch rules)…" />
							<MemberSelect name="assignee" members={actionPeople} blank="Assign to…" required />
							<input type="date" name="due" value={data.defaultDue} required aria-label="Due date" />
							<button type="submit" class="btn small primary">Assign</button>
						</form>
					{/if}
				</div>
			</details>
		{/if}

		{#if !presenting}
		{#if data.ratifiedDecisions.length > 0}
			<section class="card stack meeting-dec-strip">
				<div class="meeting-dec-head">
					<h2 class="section-title" style="margin: 0;">Decisions from this meeting <span class="count">{data.ratifiedDecisions.length}</span></h2>
					<a class="link-btn small" href="/decisions">All decisions →</a>
				</div>
				<ul class="meeting-dec-list">
					{#each data.ratifiedDecisions as d (d.id)}
						<li>
							<a href="/decisions/{d.id}">
								<span class="md-badge st-{d.status}">{statusLabel(d.status)}</span>
								<strong>{d.title}</strong>
								<span class="hint">{scopeLabel(d)}{d.vote_summary ? ` · ${formatVoteSummary(d.vote_summary)}` : ''}</span>
							</a>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
		<!-- BACKLINKS -->
		<Backlinks items={data.backlinks} />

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
</div>

<style>
	.is-presenting {
		position: fixed;
		inset: 0;
		z-index: 200;
		background: var(--bg);
		color: var(--fg);
		display: flex;
		flex-direction: column;
		overflow-y: auto;
	}
	.present-bar {
		position: sticky;
		top: 0;
		z-index: 20;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 16px;
		padding: 10px 24px;
		background: color-mix(in srgb, var(--surface) 94%, var(--bg));
		border-bottom: 1px solid var(--line);
		-webkit-backdrop-filter: blur(12px);
		backdrop-filter: blur(12px);
	}
	.present-meta {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 10px;
		font-size: 0.94rem;
		min-width: 0;
	}
	.present-tabs {
		width: auto !important;
		flex: 0 0 auto;
		margin: 0 !important;
		display: inline-flex !important;
	}
	.present-controls {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex: 0 0 auto;
	}
	.present-stage {
		width: min(1060px, 100%);
		margin: 0 auto;
		padding: 26px 28px 180px;
	}
	@media (max-width: 640px) {
		.present-bar {
			padding: 10px 14px;
		}
		.present-stage {
			padding: 18px 14px 160px;
		}
	}
	.meeting-unified {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}
	/* The flex layout above would otherwise show this panel under the other two tabs as well. */
	.meeting-unified[hidden] {
		display: none;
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
	.quick-action-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.quick-action-row input[type='text'] {
		flex: 1 1 220px;
		min-width: 0;
	}
	.quick-action-row :global(select),
	.quick-action-row input[type='date'] {
		flex: 0 1 auto;
		width: auto;
	}
	.action-row-compact {
		grid-template-columns: minmax(0, 1fr) !important;
		gap: 8px !important;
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
	.meeting-dec-strip {
		border-left: 3px solid var(--good, #34d399);
		gap: 8px;
		padding: 12px 16px;
	}
	.meeting-dec-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.meeting-dec-list {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.meeting-dec-list a {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 10px;
		padding: 7px 10px;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: var(--surface-2);
		color: var(--fg);
		text-decoration: none;
		font-size: 0.9rem;
	}
	.meeting-dec-list a:hover {
		border-color: var(--line-strong);
		background: var(--raised);
	}
	.md-badge {
		display: inline-flex;
		align-items: center;
		height: 20px;
		padding: 0 7px;
		border-radius: 999px;
		font-size: 0.72rem;
		font-weight: 700;
	}
	.md-badge.st-active {
		background: color-mix(in srgb, var(--good, #34d399) 16%, var(--surface));
		color: var(--good, #34d399);
	}
	.md-badge.st-proposed {
		background: color-mix(in srgb, var(--blue, #60a5fa) 16%, var(--surface));
		color: var(--blue, #60a5fa);
	}
</style>
