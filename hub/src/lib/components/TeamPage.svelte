<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { backdropClose, opensDialog, peopleList } from '$lib/actions.js';
	import { surveyPath } from '$lib/club-needs';
	import { formatDate, formatTimestamp } from '$lib/dates';
	import { isExec } from '$lib/perm';
	import type { Viewer } from '$lib/types';
	import { collapseTasks, dueParts, netIds } from '$lib/ui';
	import type { TeamPageData, TeamTab } from '$lib/server/team-page';
	import BoardTaskForm from './BoardTaskForm.svelte';
	import BoardTaskList from './BoardTaskList.svelte';
	import CommitHistory from './CommitHistory.svelte';
	import Contacts from './Contacts.svelte';
	import Empty from './Empty.svelte';
	import Field from './Field.svelte';
	import Kanban from './Kanban.svelte';
	import Markdown from './Markdown.svelte';
	import MeetingList from './MeetingList.svelte';
	import MemberOptions from './MemberOptions.svelte';
	import MemberTags from './MemberTags.svelte';
	import PageHead from './PageHead.svelte';
	import PersonName from './PersonName.svelte';
	import RosterPanel from './RosterPanel.svelte';
	import SubteamCards from './SubteamCards.svelte';
	import TaskList from './TaskList.svelte';
	import TeamLibrary from './TeamLibrary.svelte';

	/** A team's workspace (with sub-tabs), or one subteam's view of it (`data.selected`). */
	let { data }: { data: TeamPageData & { viewer: Viewer } } = $props();
	const v = $derived(data.viewer);
	const team = $derived(data.team);
	const selected = $derived(data.selected);
	const tab = $derived(data.tab);
	const execs = $derived(data.members.filter((member) => member.role === 'exec'));
	const netId = $derived(netIds(data.members));
	const availNetId = $derived(netIds(data.availablePeople));
	const onSubteam = (subteamId: number) => data.members.filter((m) => data.subRoster.some((r) => r.subteam_id === subteamId && r.member_id === m.id));
	const inSubteam = (subteamId: number, memberId: number) => data.subRoster.some((r) => r.subteam_id === subteamId && r.member_id === memberId);

	const openTaskCount = $derived(
		data.tasks.filter((t) => t.status !== 'done').length + data.legacy.filter((t) => t.status === 'open').length
	);
	const fileCount = $derived(data.teamFiles.length + data.library.length);

	const IMAGE_RE = /^image\/(jpeg|png|gif|webp|avif)$/i;
	let selectedFolder = $state('');
	let creatingFolder = $state(false);
	let newFolderName = $state('');
	let uploading = $state(false);
	let uploadProgress = $state('');
	let uploadError = $state('');
	let uploadGroup = $state('');
	let fileInput = $state<HTMLInputElement | null>(null);

	let selectedPhotos = $state<string[]>([]);
	let groupDraft = $state('');
	let renamingGroup = $state<string | null>(null);
	let renameDraft = $state('');

	$effect(() => {
		selectedFolder = data.activeFolder ?? '';
	});

	const visibleTeamFiles = $derived(
		selectedFolder ? data.teamFiles.filter((f) => f.folder === selectedFolder) : data.teamFiles
	);
	const photoFiles = $derived(visibleTeamFiles.filter((f) => IMAGE_RE.test(f.media_type)));
	const otherFiles = $derived(visibleTeamFiles.filter((f) => !IMAGE_RE.test(f.media_type)));
	const folderCount = (name: string) => data.teamFiles.filter((f) => f.folder === name).length;

	const existingPhotoGroups = $derived(
		[...new Set(data.teamFiles.map((f) => f.photo_group).filter(Boolean))].sort((a, b) => a.localeCompare(b))
	);

	const groupedPhotos = $derived.by(() => {
		const map = new Map<string, typeof photoFiles>();
		for (const f of photoFiles) {
			const g = f.photo_group || '';
			if (!map.has(g)) map.set(g, []);
			map.get(g)!.push(f);
		}
		const named = [...map.entries()]
			.filter(([g]) => g !== '')
			.sort((a, b) => {
				const da = a[1][0]?.taken_at || a[1][0]?.updated_at || '';
				const db = b[1][0]?.taken_at || b[1][0]?.updated_at || '';
				return db.localeCompare(da);
			});
		const ungrouped = map.get('') ?? [];
		return { named, ungrouped };
	});

	/** Formats an EXIF local timestamp (`YYYY-MM-DDTHH:MM:SS`) or UTC ISO string as `"Wed, Nov 18, 2026"`. */
	function formatPhotoDayDate(takenAt: string, fallbackIso: string): string {
		if (takenAt) {
			const m = takenAt.match(/^(\d{4})-(\d{2})-(\d{2})/);
			if (m) {
				const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
				return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(d);
			}
		}
		const d = new Date(fallbackIso);
		if (Number.isNaN(d.getTime())) return '';
		return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: data.zone }).format(d);
	}

	function togglePhotoSelect(key: string) {
		if (selectedPhotos.includes(key)) selectedPhotos = selectedPhotos.filter((k) => k !== key);
		else selectedPhotos = [...selectedPhotos, key];
	}

	async function savePhotoGroup(e: SubmitEvent, clear = false) {
		e.preventDefault();
		if (!selectedPhotos.length) return;
		const fd = new FormData();
		fd.set('op', 'group-photos');
		if (selectedFolder) fd.set('folder', selectedFolder);
		fd.set('group', clear ? '' : groupDraft.trim());
		fd.set('keys', selectedPhotos.join(','));
		const res = await fetch(`${data.root}/files`, { method: 'POST', body: fd, headers: { accept: 'application/json' } });
		if (res.ok) {
			selectedPhotos = [];
			groupDraft = '';
			await invalidateAll();
		}
	}

	async function submitRenameGroup(e: SubmitEvent, oldGroup: string) {
		e.preventDefault();
		const fd = new FormData();
		fd.set('op', 'rename-group');
		if (selectedFolder) fd.set('folder', selectedFolder);
		fd.set('old_group', oldGroup);
		fd.set('new_group', renameDraft.trim());
		const res = await fetch(`${data.root}/files`, { method: 'POST', body: fd, headers: { accept: 'application/json' } });
		if (res.ok) {
			renamingGroup = null;
			renameDraft = '';
			await invalidateAll();
		}
	}

	async function createFolder(e: SubmitEvent) {
		e.preventDefault();
		const name = newFolderName.trim();
		if (!name) return;
		const fd = new FormData();
		fd.set('op', 'create-folder');
		fd.set('name', name);
		const res = await fetch(`${data.root}/files`, { method: 'POST', body: fd, headers: { accept: 'application/json' } });
		if (res.ok) {
			newFolderName = '';
			creatingFolder = false;
			selectedFolder = name;
			await invalidateAll();
		}
	}

	/** Upload selected files one at a time so large multi-photo batches never hit Worker memory/request limits. */
	async function uploadFiles(e: SubmitEvent) {
		e.preventDefault();
		const list = fileInput?.files ? [...fileInput.files] : [];
		if (!list.length || uploading) return;
		uploading = true;
		uploadError = '';
		let failed: string[] = [];
		try {
			for (let i = 0; i < list.length; i++) {
				const f = list[i];
				uploadProgress = `Uploading ${i + 1} of ${list.length}: ${f.name}…`;
				if (f.size > 32 * 1024 * 1024) {
					failed.push(`${f.name} (over 32 MB)`);
					continue;
				}
				const fd = new FormData();
				if (selectedFolder) fd.set('folder', selectedFolder);
				if (uploadGroup.trim()) fd.set('photo_group', uploadGroup.trim());
				fd.append('files', f);
				try {
					const res = await fetch(`${data.root}/files`, {
						method: 'POST',
						body: fd,
						headers: { accept: 'application/json' }
					});
					if (!res.ok) {
						const body = await res.json().catch(() => null);
						failed.push(`${f.name} (${body?.error ?? `HTTP ${res.status}`})`);
					}
				} catch {
					failed.push(`${f.name} (network error)`);
				}
			}
			if (fileInput) fileInput.value = '';
			if (failed.length) {
				uploadError = `Could not upload: ${failed.join(', ')}`;
			}
			await invalidateAll();
		} finally {
			uploading = false;
			uploadProgress = '';
		}
	}

	/** The team's meetings in the next 7 days, as people on it see them first; when there are none, the next one. */
	const comingUp = $derived.by(() => {
		const week = data.upcoming.filter((m) => m.date <= data.due);
		return week.length ? week : data.upcoming.slice(0, 1);
	});

	/**
	 * The team's open tasks as people on it see them first: overdue, then the coming week, then the rest.
	 * The hub's regular tasks and the team's board tasks share one list, soonest due first; a shared task shows once.
	 */
	const openTasks = $derived.by(() => {
		const tasks = data.legacy.filter((t) => t.status === 'open');
		const board = data.tasks.filter((t) => t.status === 'open' || t.status === 'in_progress');
		return dueParts(data.today, data.due)
			.map(({ label, bad, has }) => ({
				label,
				bad,
				items: [
					...collapseTasks(tasks.filter((t) => has(t.due_date)), v.id).map(({ task, copies }) => ({ due: task.due_date, copies, card: null })),
					...board.filter((t) => has(t.due_date)).map((card) => ({ due: card.due_date, copies: [], card }))
				].sort((a, b) => a.due.localeCompare(b.due))
			}))
			.filter((p) => p.items.length > 0);
	});

	const tabs = $derived.by(() => {
		const list: { key: TeamTab; label: string; count?: number }[] = [
			{ key: 'docs', label: 'Overview' },
			{ key: 'tasks', label: 'Tasks', count: openTaskCount || undefined },
			{ key: 'meetings', label: 'Meetings', count: data.upcoming.length || undefined },
			{ key: 'files', label: 'Files', count: fileCount || undefined },
			{ key: 'members', label: 'Members', count: data.members.length || undefined }
		];
		if (data.contacts) list.push({ key: 'contacts', label: 'Outreach', count: data.contacts.total || undefined });
		return list;
	});

	let addMode = $state<'existing' | 'new'>('existing');

	function formatSize(bytes: number) {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}
</script>

{#snippet heading()}
	<span class="team-title"
		>{selected?.name ?? team.name}</span
	>
{/snippet}

<PageHead title={heading} sub={team.archived || selected?.archived ? 'Archived' : undefined}>
	{#snippet actions()}
		{#if !selected && data.manager && !team.archived}<a class="btn" href="/meetings/new">New meeting</a>{/if}
		{#if selected && data.editable}<button type="button" class="btn" aria-haspopup="dialog" aria-controls="subteam-settings-{selected.id}" data-members-dialog="subteam-settings-{selected.id}" use:opensDialog={`subteam-settings-${selected.id}`}>Edit</button>{/if}
		{#if data.canCreate}<button type="button" class="btn primary" aria-haspopup="dialog" aria-controls="new-team-task" data-members-dialog="new-team-task" use:opensDialog={'new-team-task'}>New task</button>{/if}
	{/snippet}
</PageHead>

{#if data.canCreate}
	<dialog id="new-team-task" class="members-dialog" aria-labelledby="new-team-task-title" use:backdropClose>
		<div class="members-dialog-content stack">
			<header>
				<h2 id="new-team-task-title">New team task</h2>
				<form method="dialog"><button class="btn small">Close</button></form>
			</header>
			<BoardTaskForm
				action="{data.root}/board"
				due={data.due}
				members={data.manager ? data.members : undefined}
				returnToBoard
				returnPath={selected ? data.back : `${data.root}?tab=tasks`}
				subteams={data.manager ? data.subteams.filter((s) => !s.archived) : undefined}
				assignedPeople={data.assignedPeople}
				assignedSubteams={data.assignedSubteams}
			/>
		</div>
	</dialog>
{/if}

<div class="stack">
	{#if selected}
		<section class="stack">
			<!-- The name is the page title and Edit is in the page head (it also sets who's on it). -->
			<div class="subteam-heading">
				<div>
					<a href={data.root}>← {team.name}</a>
					{#if selected.description}<Markdown text={selected.description} />{/if}
				</div>
				<RosterPanel id="subteam-{selected.id}-members" name={selected.name} members={onSubteam(selected.id)} />
			</div>
			{#if data.editable}
				<dialog id="subteam-settings-{selected.id}" class="members-dialog" aria-labelledby="subteam-settings-title-{selected.id}" use:backdropClose>
					<div class="members-dialog-content stack">
						<header>
							<h2 id="subteam-settings-title-{selected.id}">Edit subteam</h2>
							<form method="dialog"><button class="btn small">Close</button></form>
						</header>
						<form method="post" action="{data.root}/subteams/{selected.id}" class="stack">
							<Field label="Name"><input name="name" required maxlength={100} value={selected.name} /></Field>
							<Field label="What the subteam is working on"><textarea name="description" maxlength={5000} rows={3} value={selected.description}></textarea></Field>
							<label class="check"><input type="checkbox" name="archived" value="1" checked={!!selected.archived} /> Archived</label>
							<fieldset>
								<legend>Subteam members</legend>
								<div class="selection-grid" data-pick-people use:peopleList>
									{#each data.members as m}
										<label class="check"><input type="checkbox" name="member" value={m.id} checked={inSubteam(selected.id, m.id)} /> <PersonName p={m} {netId} /></label>
									{/each}
								</div>
							</fieldset>
							<div><button class="btn small primary">Save subteam</button></div>
						</form>
					</div>
				</dialog>
			{/if}
		</section>
		<Kanban tasks={data.tasks} legacy={data.legacy} viewer={v} today={data.today} back={data.back} />
	{:else}
		<nav class="team-tabs" aria-label="{team.name} workspace sections">
			{#each tabs as t (t.key)}
				<a
					class="team-tab"
					href="{data.root}?tab={t.key}"
					aria-current={tab === t.key ? 'page' : undefined}
				>
					<span>{t.label}</span>
					{#if t.count}<span class="team-tab-count">{t.count}</span>{/if}
				</a>
			{/each}
		</nav>

		{#if tab === 'docs'}
			{@const recentDone = (data.legacy ?? []).filter((t) => t.status === 'done').slice(0, 5)}
			{@const recentMeetings = (data.recent ?? []).slice(0, 4)}
			{#if data.decisions.length > 0}
				<section class="team-decisions-strip card">
					<div class="team-dec-head">
						<h2 class="section-title" style="margin: 0;">Active decisions <span class="count">{data.decisions.length}</span></h2>
						<div class="team-dec-links">
							{#if data.manager && !team.archived}
								<a class="link-btn small" href="/decisions?new_team={team.id}">+ Propose</a>
							{/if}
							<a class="link-btn small" href="/decisions?scope=team&team={team.id}">All →</a>
						</div>
					</div>
					<ul class="team-dec-list">
						{#each data.decisions as d (d.id)}
							<li>
								<a href="/decisions/{d.id}">
									<strong>{d.title}</strong>
									{#if d.owner_name || d.decided_on}
										<span class="hint">{d.owner_name ? `Owner: ${d.owner_name}` : ''}{d.owner_name && d.decided_on ? ' · ' : ''}{d.decided_on ? formatDate(d.decided_on, data.today) : ''}</span>
									{/if}
								</a>
							</li>
						{/each}
					</ul>
				</section>
			{/if}
			{#if data.onTeam && (data.upcoming.length > 0 || openTasks.length > 0 || recentDone.length > 0 || recentMeetings.length > 0)}
				<div class="team-next">
					{#if data.upcoming.length > 0}
						<section>
							<h2 class="section-title">Coming up</h2>
							<MeetingList meetings={comingUp} today={data.today} />
						</section>
					{/if}
					{#each openTasks as part (part.label)}
						<section>
							<h2 class="section-title" class:bad={part.bad}>{part.label} <span class="count">{part.items.length}</span></h2>
							<ul class="tasks">
								{#each part.items as item}
									{#if item.card}
										<BoardTaskList bare team={false} tasks={[item.card]} viewer={v} today={data.today} back={data.back} />
									{:else}
										<TaskList bare tasks={item.copies} today={data.today} viewer={v} show={['assignee']} back={data.back} groups={data.groups} />
									{/if}
								{/each}
							</ul>
						</section>
					{/each}
					{#if recentDone.length > 0}
						<section>
							<h2 class="section-title">Recently completed <span class="count">{recentDone.length}</span></h2>
							<TaskList tasks={recentDone} today={data.today} viewer={v} show={['assignee', 'meeting']} back={data.back} />
						</section>
					{/if}
					{#if recentMeetings.length > 0}
						<section>
							<h2 class="section-title">Recent meetings</h2>
							<MeetingList meetings={recentMeetings} today={data.today} />
						</section>
					{/if}
				</div>
			{/if}
			<div class="stack">
				<div class="team-meta-bar">
					<p class="team-exec">
						<!-- Who heads the team, the way the website names them, and where to book time with them. -->
						{#if execs.length}{team.kind === 'exec' ? 'Execs' : execs.length === 1 ? 'Head' : 'Heads'} · {#each execs as member, index}{#if index > 0}{', '}{/if}<a href="/people/{member.id}">{member.name}</a>{/each}{#if data.about?.bookings.length}{#each data.about.bookings as booking}{' · '}<a href={booking.url} target="_blank" rel="noopener noreferrer">{data.about.bookings.length === 1 ? 'Book office hours' : `Office hours with ${booking.name}`}</a>{/each}{:else if team.cal_url}{' · '}<a
									href={team.cal_url}
									target="_blank"
									rel="noopener noreferrer">Book office hours</a
								>{/if}{/if}
					</p>
					{#if data.resources.length > 0}
						<nav class="team-resource-links" aria-label="Team links">
							{#each data.resources as [label, url]}
								<a href={url} target="_blank" rel="noopener noreferrer" aria-label="{label} (opens in a new tab)" title={label}>
									{#if label === 'Discord'}
										<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"
											><path
												d="M19.7 5.3A18 18 0 0 0 15.3 4l-.5 1a16.5 16.5 0 0 0-5.6 0l-.5-1a18 18 0 0 0-4.4 1.3C1.5 9.5.8 13.6 1.2 17.6a18 18 0 0 0 5.4 2.7l1.2-1.9-1.8-.9.4-.3a12.8 12.8 0 0 0 11.2 0l.4.3-1.8.9 1.2 1.9a18 18 0 0 0 5.4-2.7c.5-4.6-.8-8.7-3.1-12.3ZM8.5 15.2c-1.1 0-2-1-2-2.2s.9-2.2 2-2.2 2 1 2 2.2-.9 2.2-2 2.2Zm7 0c-1.1 0-2-1-2-2.2s.9-2.2 2-2.2 2 1 2 2.2-.9 2.2-2 2.2Z"
											/></svg
										>
									{:else}
										<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"
											><path
												d="M12 .8a11.2 11.2 0 0 0-3.54 21.83c.56.1.77-.24.77-.54v-2.15c-3.14.68-3.8-1.33-3.8-1.33-.51-1.3-1.25-1.65-1.25-1.65-1.02-.7.08-.69.08-.69 1.13.08 1.72 1.16 1.72 1.16 1 1.71 2.62 1.22 3.26.93.1-.72.39-1.22.7-1.5-2.51-.29-5.15-1.26-5.15-5.58 0-1.23.44-2.24 1.15-3.03-.12-.28-.5-1.43.11-2.98 0 0 .94-.3 3.08 1.16a10.7 10.7 0 0 1 5.6 0c2.14-1.46 3.08-1.16 3.08-1.16.61 1.55.23 2.7.11 2.98.71.79 1.15 1.8 1.15 3.03 0 4.33-2.65 5.29-5.17 5.57.4.35.76 1.03.76 2.08v3.16c0 .3.2.65.77.54A11.2 11.2 0 0 0 12 .8Z"
											/></svg
										>
									{/if}
								</a>
							{/each}
						</nav>
					{/if}
				</div>

				<!-- An empty document is shown only to someone who can write it, as the one button that starts it. -->
				{#if data.about?.page?.body || (!team.archived && (data.about?.pageEditable || (data.about?.canEditWebsite && data.about?.page)))}
					<article class="card handbook" id="about">
						<header class="team-handbook-head">
							<div>
								<h2 class="section-title">{team.name} knowledge base</h2>
								{#if data.about?.page?.edited_at}
									<p class="hint" style="margin: 2px 0 0;">
										Edited by {data.about.page.editor ?? 'someone'}, {formatTimestamp(data.about.page.edited_at, data.zone)}
									</p>
								{/if}
							</div>
							{#if !team.archived}
								<div class="doc-actions">
									<!-- One Edit for the team's document, its website info and its links: they open together. -->
									{#if data.about?.pageEditable || (data.about?.canEditWebsite && data.about?.page)}
										<a class="btn small" href={data.about?.page ? `/handbook/${data.about.page.slug}?edit` : `${data.root}/context`}>
											{data.about?.page?.body || !data.about?.pageEditable ? 'Edit' : 'Add document'}
										</a>
									{/if}
								</div>
							{/if}
						</header>
						{#if data.about?.page?.body}<Markdown text={data.about.page.body} />{/if}
					</article>
				{/if}

				{#if data.clubNeedsSurvey}
					<section class="card team-forms">
						<h2 class="section-title">Forms</h2>
						<div class="team-form-row">
							<a href={surveyPath}>{data.clubNeedsSurvey.title}</a>
							{#if data.clubNeedsSurvey.responseCount !== null}
								<span class="hint">{data.clubNeedsSurvey.responseCount} {data.clubNeedsSurvey.responseCount === 1 ? 'response' : 'responses'}</span>
							{/if}
						</div>
					</section>
				{/if}

				{#if !data.about?.overviewInDocument && (data.about?.line || data.about?.goals.length || data.about?.code.length || data.about?.canEditWebsite)}
					<section class="card team-public-overview">
						<header class="team-handbook-head">
							<div>
								<h2 class="section-title">On the website</h2>
								{#if data.about?.website && data.about?.k}
									<p class="hint" style="margin: 2px 0 0;">
										Published on <a href="https://agenticaiuw.com/teams/{data.about.k}/" target="_blank" rel="noopener noreferrer">agenticaiuw.com/teams/{data.about.k}/ ↗</a>
									</p>
								{:else if !data.about?.website}
									<p class="hint" style="margin: 2px 0 0;">Not listed on the public website yet.</p>
								{/if}
							</div>
							{#if !team.archived && data.about?.canEditWebsite && data.about?.page && !data.about.website}
								<a class="btn small" href="/handbook/{data.about.page.slug}?field=team-website#team-website">Add to website</a>
							{/if}
						</header>
						{#if data.about?.line}<p class="team-line">{data.about.line}</p>{/if}
						{#if data.about?.goals.length}
							<h3 class="team-about-label">{data.about.goalsLabel}</h3>
							<ul class="team-goals">{#each data.about.goals as goal}<li>{goal}</li>{/each}</ul>
						{/if}
						{#if data.about?.code.length}
							<h3 class="team-about-label">{data.about.codeLabel}</h3>
							<p class="team-line">
								{#each data.about.code as folder, i}{#if i > 0}{', '}{/if}{#if /^https?:\/\//i.test(folder)}<a href={folder} target="_blank" rel="noopener noreferrer">{folder.replace(/^https?:\/\/(?:www\.)?(?:github\.com\/)?/i, '').replace(/\/+$/, '')} ↗</a>{:else if data.about.repoHref}<a href="{data.about.repoHref}/tree/main/{folder.replace(/^\/+/, '')}" target="_blank" rel="noopener noreferrer">{folder} ↗</a>{:else}<code>{folder}</code>{/if}{/each}
							</p>
						{/if}
					</section>
				{/if}

				{#if team.kind !== 'exec'}
					<SubteamCards root={data.root} subteams={data.subteams} members={data.members} subRoster={data.subRoster} editable={data.editable} />
				{/if}

				{#if data.about?.commits.length}
					<CommitHistory
						commits={data.about.commits}
						zone={data.zone}
						here={data.about.page ? `/handbook/${data.about.page.slug}` : `${data.root}?tab=docs`}
						currentId={data.about.page?.latestId ?? null}
						latestId={data.about.page?.latestId ?? null}
					/>
				{/if}
			</div>
		{:else if tab === 'tasks'}
			<div class="stack">
				<Kanban tasks={data.tasks} legacy={data.legacy} viewer={v} today={data.today} back="{data.root}?tab=tasks" />
			</div>
		{:else if tab === 'meetings'}
			<div class="grid-2">
				<section>
					<h2 class="section-title">Upcoming meetings</h2>
					<MeetingList meetings={data.upcoming} today={data.today} />
				</section>
				<section>
					<h2 class="section-title">Recent meetings</h2>
					{#if data.recent.length > 0}
						<MeetingList meetings={data.recent} today={data.today} />
					{:else}
						<Empty>No recent meetings.</Empty>
					{/if}
				</section>
			</div>
		{:else if tab === 'files'}
			<div class="stack">
				<section class="card stack" id="team-files">
					<header class="team-handbook-head">
						<div>
							<h2 class="section-title">
								{team.name} files {#if selectedFolder}· {selectedFolder}{/if}
								<span class="count">{visibleTeamFiles.length}</span>
							</h2>
							<p class="hint" style="margin: 2px 0 0;">Store team photos, invoices, receipts, specs, slides, or PDFs directly in {team.name}’s storage.</p>
						</div>
						{#if data.canUploadFile}
							<button type="button" class="btn small" onclick={() => (creatingFolder = !creatingFolder)}>
								{creatingFolder ? 'Cancel' : '+ New folder'}
							</button>
						{/if}
					</header>

					<div class="folder-bar" role="tablist" aria-label="Folders">
						<button
							type="button"
							role="tab"
							aria-selected={selectedFolder === ''}
							class="folder-pill"
							class:is-active={selectedFolder === ''}
							onclick={() => (selectedFolder = '')}
						>
							All files <span class="folder-count">{data.teamFiles.length}</span>
						</button>
						{#each data.teamFolders as folder (folder)}
							<button
								type="button"
								role="tab"
								aria-selected={selectedFolder === folder}
								class="folder-pill"
								class:is-active={selectedFolder === folder}
								onclick={() => (selectedFolder = folder)}
							>
								<span aria-hidden="true">📁</span> {folder} <span class="folder-count">{folderCount(folder)}</span>
							</button>
						{/each}
					</div>

					{#if creatingFolder && data.canUploadFile}
						<form method="post" action="{data.root}/files" class="folder-create-form" onsubmit={createFolder}>
							<input type="hidden" name="op" value="create-folder" />
							<!-- svelte-ignore a11y_autofocus -->
							<input
								name="name"
								placeholder="Folder name (e.g. Photos, Receipts)…"
								maxlength={80}
								required
								autofocus
								bind:value={newFolderName}
							/>
							<button class="btn primary small">Create folder</button>
						</form>
					{/if}

					{#if data.canUploadFile}
						<form method="post" action="{data.root}/files" enctype="multipart/form-data" class="team-upload-form" onsubmit={uploadFiles}>
							{#if selectedFolder}<input type="hidden" name="folder" value={selectedFolder} />{/if}
							<input
								bind:this={fileInput}
								type="file"
								name="files"
								multiple
								required
								disabled={uploading}
								aria-label="Choose files to upload to {selectedFolder || team.name}"
							/>
							<input
								type="text"
								name="photo_group"
								list="team-photo-groups"
								maxlength={100}
								placeholder="Group name (optional)…"
								disabled={uploading}
								bind:value={uploadGroup}
								class="upload-group-input"
								aria-label="Optional photo group name"
							/>
							<button class="btn primary small" disabled={uploading}>
								{uploading ? 'Uploading…' : selectedFolder ? `Upload to ${selectedFolder}` : 'Upload files'}
							</button>
						</form>
						<datalist id="team-photo-groups">
							{#each existingPhotoGroups as g (g)}
								<option value={g}></option>
							{/each}
						</datalist>
						{#if uploadProgress}
							<p class="hint" style="margin: 0;">{uploadProgress}</p>
						{/if}
						{#if uploadError}
							<p class="upload-err">{uploadError}</p>
						{/if}
					{/if}

					{#if selectedPhotos.length > 0 && data.canUploadFile}
						<form class="photo-group-bar" onsubmit={(e) => savePhotoGroup(e, false)}>
							<span class="photo-sel-count">{selectedPhotos.length} selected</span>
							<input
								type="text"
								list="team-photo-groups"
								maxlength={100}
								placeholder="Name this group…"
								required
								bind:value={groupDraft}
							/>
							<button class="btn primary small" type="submit">Name group</button>
							<button class="btn small ghost" type="button" onclick={(e) => savePhotoGroup(e as unknown as SubmitEvent, true)}>Ungroup</button>
							<button class="btn small ghost" type="button" onclick={() => (selectedPhotos = [])}>Clear</button>
						</form>
					{/if}

					{#snippet photoCard(f: (typeof photoFiles)[number])}
						{@const isSelected = selectedPhotos.includes(f.key)}
						<figure class="photo-card" class:is-selected={isSelected}>
							<div class="photo-thumb-wrap">
								<a class="photo-thumb-link" href="/files/{encodeURIComponent(f.key)}?inline=1" target="_blank" rel="noopener">
									<img src="/files/{encodeURIComponent(f.key)}?inline=1" alt={f.name} loading="lazy" />
								</a>
								{#if data.canUploadFile}
									<label class="photo-check" title="Select photo to group">
										<input type="checkbox" checked={isSelected} onchange={() => togglePhotoSelect(f.key)} />
									</label>
								{/if}
							</div>
							<figcaption class="photo-meta">
								<div class="photo-date">{formatPhotoDayDate(f.taken_at, f.updated_at)}</div>
								<div class="photo-name" title={f.name}>{f.name}</div>
								<div class="hint" style="font-size: 0.76rem;">
									{formatSize(f.size)}{#if !selectedFolder && f.folder} · {f.folder}{/if}
								</div>
								<div class="photo-actions">
									<a class="btn small" href="/files/{encodeURIComponent(f.key)}" data-sveltekit-reload>Download</a>
									{#if f.canRemove}
										<form
											method="post"
											action="{data.root}/files/{encodeURIComponent(f.key)}/remove"
											onsubmit={(e) => {
												if (!confirm(`Remove ${f.name}?`)) e.preventDefault();
											}}
										>
											<button class="btn small danger">Remove</button>
										</form>
									{/if}
								</div>
							</figcaption>
						</figure>
					{/snippet}

					{#if groupedPhotos.named.length}
						<div class="photo-groups-stack">
							{#each groupedPhotos.named as [groupName, items] (groupName)}
								<div class="photo-group-section">
									<header class="photo-group-head">
										{#if renamingGroup === groupName}
											<form class="photo-rename-form" onsubmit={(e) => submitRenameGroup(e, groupName)}>
												<!-- svelte-ignore a11y_autofocus -->
												<input type="text" maxlength={100} autofocus bind:value={renameDraft} placeholder="Group name (leave blank to ungroup)" />
												<button class="btn small primary" type="submit">Save</button>
												<button class="btn small ghost" type="button" onclick={() => (renamingGroup = null)}>Cancel</button>
											</form>
										{:else}
											<div class="photo-group-title-row">
												<h3 class="photo-group-title">{groupName}</h3>
												<span class="hint" style="margin: 0; font-size: 0.82rem;">
													{items.length} {items.length === 1 ? 'photo' : 'photos'} · {formatPhotoDayDate(items[0].taken_at, items[0].updated_at)}
												</span>
											</div>
											{#if data.canUploadFile}
												<button
													type="button"
													class="btn small ghost"
													onclick={() => {
														renamingGroup = groupName;
														renameDraft = groupName;
													}}>Rename</button
												>
											{/if}
										{/if}
									</header>
									<div class="photo-grid">
										{#each items as f (f.key)}
											{@render photoCard(f)}
										{/each}
									</div>
								</div>
							{/each}
						</div>
					{/if}

					{#if groupedPhotos.ungrouped.length}
						{#if groupedPhotos.named.length}
							<h3 class="photo-group-title" style="margin: 6px 0 0;">Ungrouped photos</h3>
						{/if}
						<div class="photo-grid">
							{#each groupedPhotos.ungrouped as f (f.key)}
								{@render photoCard(f)}
							{/each}
						</div>
					{/if}

					{#if otherFiles.length}
						<ul class="team-file-list">
							{#each otherFiles as f (f.key)}
								<li class="team-file-row">
									<div class="team-file-info">
										<a href="/files/{encodeURIComponent(f.key)}" data-sveltekit-reload>{f.name}</a>
										<span class="hint">
											{formatSize(f.size)}{#if !selectedFolder && f.folder} · 📁 {f.folder}{/if}{#if f.uploader} · Uploaded by {f.uploader}{/if} · {formatTimestamp(f.updated_at, data.zone)}
										</span>
									</div>
									<div class="doc-actions">
										<a class="btn small" href="/files/{encodeURIComponent(f.key)}" data-sveltekit-reload>Download</a>
										{#if f.canRemove}
											<form
												method="post"
												action="{data.root}/files/{encodeURIComponent(f.key)}/remove"
												onsubmit={(e) => {
													if (!confirm(`Remove ${f.name}?`)) e.preventDefault();
												}}
											>
												<button class="btn small danger">Remove</button>
											</form>
										{/if}
									</div>
								</li>
							{/each}
						</ul>
					{/if}

					{#if !visibleTeamFiles.length}
						<Empty>
							{selectedFolder ? `No files in ${selectedFolder} yet.` : `No files uploaded to ${team.name} yet.`}
						</Empty>
					{/if}
				</section>
				<TeamLibrary items={data.library} root={data.root} subteams={data.selectedIds} filters={data.libraryFilters} />
			</div>
		{:else if tab === 'members'}
			<div class="stack">
				{#if data.canAddMember}
					<section class="card stack">
						<header class="team-handbook-head">
							<h2 class="section-title">Add member to {team.name}</h2>
							<div class="add-mode-toggle" role="tablist" aria-label="Add member method">
								<button
									type="button"
									class="btn small"
									class:primary={addMode === 'existing'}
									onclick={() => (addMode = 'existing')}
								>Existing Hub member</button>
								<button
									type="button"
									class="btn small"
									class:primary={addMode === 'new'}
									onclick={() => (addMode = 'new')}
								>New person (not in Hub yet)</button>
							</div>
						</header>
						{#if addMode === 'existing'}
							{#if data.availablePeople.length}
								<form method="post" action="{data.root}/members" class="team-add-member-form">
									<Field label="Person">
										<select name="member" required>
											<option value="">Choose a member…</option>
											{#each data.availablePeople as p (p.id)}
												<option value={p.id}>{p.name}{availNetId(p) ? ` (${availNetId(p)})` : ''} — {p.email}</option>
											{/each}
										</select>
									</Field>
									{#if isExec(v) && team.kind !== 'exec'}
										<label class="check"><input type="checkbox" name="lead" value="1" /> Team lead</label>
									{/if}
									<div><button class="btn primary">Add to {team.name}</button></div>
								</form>
							{:else}
								<p class="hint">Everyone on the Hub roster is already on {team.name}. Switch to “New person” above to invite someone new.</p>
							{/if}
						{:else}
							<form method="post" action="{data.root}/members" class="team-add-member-form">
								<div class="team-new-person-grid">
									<Field label="Full name"><input name="name" maxlength={100} required placeholder="Jane Badger" /></Field>
									<Field label="Email"><input type="email" name="email" maxlength={200} required placeholder="jbadger@wisc.edu" /></Field>
								</div>
								{#if isExec(v) && team.kind !== 'exec'}
									<label class="check"><input type="checkbox" name="lead" value="1" /> Team lead</label>
								{/if}
								<div><button class="btn primary">Add new member to Hub & {team.name}</button></div>
							</form>
						{/if}
					</section>
				{/if}

				<section class="card stack">
					<h2 class="section-title">Roster <span class="count">{data.members.length}</span></h2>
					{#if data.members.length}
						<ul class="team-members">
							{#each data.members as m (m.id)}
								<li class="team-roster-row">
									<div class="team-roster-person">
										<a href="/people/{m.id}">{m.name}</a>
										<MemberTags {m} />
										<span class="hint">{m.available_hours == null ? 'Hours not set' : `${m.available_hours} h/week`}</span>
										{#if m.can_manage_page && m.role !== 'exec'}<span class="tag">Page editor</span>{/if}
									</div>
									{#if isExec(v)}<MemberOptions {team} m={{ ...m, member_id: m.id }} />{/if}
								</li>
							{/each}
						</ul>
					{:else}
						<Empty>No members yet.</Empty>
					{/if}
				</section>

				{#if data.signups.length}
					<details class="card disclose team-signups" open>
						<summary>Sign-ups ({data.signups.length})</summary>
						<ul class="team-signup-list">
							{#each data.signups as s, i (i)}
								<li><span class="team-signup-name">{s.name}</span><span class="hint">{s.major} · {formatDate(s.day, data.today)}</span></li>
							{/each}
						</ul>
					</details>
				{/if}
			</div>
		{:else if tab === 'contacts' && data.contacts}
			<Contacts data={data.contacts} root={data.root} />
		{/if}
	{/if}
</div>

<style>
	.team-tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		border-bottom: 1px solid var(--line);
		padding-bottom: 8px;
	}
	.team-tab {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border-radius: 8px;
		text-decoration: none;
		color: var(--muted);
		font-weight: 500;
		font-size: 14px;
	}
	.team-tab:hover {
		color: var(--fg);
		background: var(--surface-2, rgba(255, 255, 255, 0.04));
	}
	.team-tab[aria-current='page'] {
		color: var(--fg);
		background: var(--surface-2, rgba(255, 255, 255, 0.08));
		font-weight: 600;
	}
	.team-tab-count {
		font-size: 12px;
		padding: 1px 6px;
		border-radius: 999px;
		background: rgba(148, 163, 184, 0.16);
		color: var(--muted);
	}
	.team-next {
		display: grid;
		gap: 28px;
		margin-bottom: 14px;
	}
	.team-next .section-title {
		margin: 0 0 10px;
	}
	.team-meta-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}
	.team-line { margin: 0; max-width: 46rem; line-height: 1.55; }
	.team-about-label { margin: 14px 0 4px; font-size: 14px; font-weight: 700; }
	.team-goals { margin: 0 0 8px; padding-left: 20px; max-width: 46rem; line-height: 1.5; }
	.team-public-overview .hint { margin: 6px 0 0; }
	.doc-actions { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
	.team-handbook-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
	.team-handbook-head .section-title { margin: 0; min-width: 0; overflow-wrap: anywhere; }
	.team-upload-form {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		align-items: center;
		padding: 12px;
		border: 1px dashed var(--line);
		border-radius: 10px;
	}
	.team-file-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 8px;
	}
	.team-file-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
	}
	.team-file-info {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.team-file-info a {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.add-mode-toggle {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.team-add-member-form {
		display: grid;
		gap: 12px;
		max-width: 38rem;
	}
	.team-new-person-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
	}
	/* The name wraps; the "⋯" menu stays at the right edge, so its panel always opens on screen. */
	.team-roster-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
	}
	.team-roster-person {
		display: flex;
		flex: 1;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 8px;
		min-width: 0;
	}
	.team-signups { margin-bottom: 20px; }
	.team-form-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
	.team-form-row a { font-weight: 600; }
	.team-signup-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
	.team-signup-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; min-width: 0; }
	.team-signup-name { font-weight: 500; overflow-wrap: anywhere; }
	.team-signup-list .hint { overflow-wrap: anywhere; }
	.folder-bar {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.folder-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border-radius: 999px;
		border: 1px solid var(--line-strong);
		background: var(--bg);
		color: var(--muted);
		font: 500 0.86rem/1.2 var(--sans);
		cursor: pointer;
		transition: background-color 0.12s, color 0.12s, border-color 0.12s;
	}
	.folder-pill:hover {
		color: var(--fg);
		background: var(--surface-2);
	}
	.folder-pill.is-active {
		color: var(--fg);
		background: var(--surface-3);
		border-color: var(--accent);
	}
	.folder-count {
		font-size: 0.76rem;
		font-variant-numeric: tabular-nums;
		color: var(--muted);
	}
	.folder-create-form {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.folder-create-form input {
		flex: 1 1 220px;
		min-width: 0;
	}
	.upload-err {
		margin: 0;
		font-size: 0.85rem;
		color: #fca5a5;
	}
	.upload-group-input {
		max-width: 220px;
	}
	.photo-group-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding: 10px 12px;
		border-radius: 12px;
		border: 1px solid var(--accent);
		background: color-mix(in srgb, var(--accent) 10%, var(--bg));
	}
	.photo-group-bar input {
		flex: 1 1 180px;
		min-width: 0;
	}
	.photo-sel-count {
		font-size: 0.84rem;
		font-weight: 600;
		white-space: nowrap;
	}
	.photo-groups-stack {
		display: flex;
		flex-direction: column;
		gap: 20px;
	}
	.photo-group-section {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-top: 6px;
		border-top: 1px solid var(--line);
	}
	.photo-group-section:first-child {
		border-top: 0;
		padding-top: 0;
	}
	.photo-group-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
	}
	.photo-group-title-row {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 6px 10px;
	}
	.photo-group-title {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
	}
	.photo-rename-form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		width: 100%;
	}
	.photo-rename-form input {
		flex: 1 1 200px;
		min-width: 0;
	}
	.photo-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
		gap: 12px;
	}
	.photo-card {
		margin: 0;
		background: var(--bg);
		border: 1.5px solid var(--line);
		border-radius: 12px;
		overflow: hidden;
		display: flex;
		flex-direction: column;
		transition: border-color 0.14s ease;
	}
	.photo-card.is-selected {
		border-color: var(--accent);
	}
	.photo-thumb-wrap {
		position: relative;
	}
	.photo-check {
		position: absolute;
		top: 8px;
		left: 8px;
		width: 24px;
		height: 24px;
		border-radius: 7px;
		background: rgba(12, 11, 10, 0.72);
		border: 1px solid rgba(255, 255, 255, 0.25);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
	}
	.photo-check input {
		margin: 0;
		width: 15px;
		height: 15px;
		accent-color: var(--accent);
		cursor: pointer;
	}
	.photo-date {
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--fg);
	}
	.photo-thumb-link {
		display: block;
		aspect-ratio: 4 / 3;
		background: #0c0b0a;
		overflow: hidden;
	}
	.photo-thumb-link img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
		transition: transform 0.18s ease;
	}
	.photo-thumb-link:hover img {
		transform: scale(1.03);
	}
	.photo-meta {
		padding: 10px 12px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.photo-name {
		font-size: 0.84rem;
		font-weight: 500;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.photo-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 2px;
	}
	@media (max-width: 640px) {
		.team-new-person-grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	.team-decisions-strip {
		border-left: 3px solid var(--good, #34d399);
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px 16px;
	}
	.team-dec-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.team-dec-links {
		display: inline-flex;
		align-items: center;
		gap: 10px;
	}
	.team-dec-list {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 5px;
	}
	.team-dec-list a {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 4px 12px;
		padding: 6px 9px;
		border-radius: 7px;
		background: var(--surface-2);
		border: 1px solid var(--line);
		text-decoration: none;
		color: var(--fg);
		font-size: 0.9rem;
	}
	.team-dec-list a:hover {
		border-color: var(--line-strong);
		background: var(--raised);
	}
</style>
