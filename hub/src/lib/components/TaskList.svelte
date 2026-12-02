<script lang="ts">
	import type { Snippet } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { canCompleteTask, canManageTask } from '$lib/perm';
	import type { TaskRow, Viewer } from '$lib/types';
	import { collapseTasks, type GroupStats } from '$lib/ui';
	import Due from './Due.svelte';
	import Empty from './Empty.svelte';

	let {
		tasks,
		today,
		viewer,
		show = ['assignee', 'team'],
		back,
		empty = 'Nothing here.',
		groups = undefined,
		by = 'title',
		removable = false,
		bare = false
	}: {
		tasks: TaskRow[];
		today: string;
		viewer: Viewer;
		show?: ('assignee' | 'team' | 'meeting')[];
		back: string;
		empty?: string | Snippet;
		/** When given, a shared task shows once, with everyone's progress. */
		groups?: GroupStats;
		/** 'assignee' names each row by person, for the copies of one shared task. */
		by?: 'title' | 'assignee';
		/** With by="assignee": a button to take each person off the shared task, for those who manage it. */
		removable?: boolean;
		/** Just the rows, for a list that another component wraps (a team page mixing these with board tasks). */
		bare?: boolean;
	} = $props();

	const rows = $derived(groups ? collapseTasks(tasks, viewer.id) : tasks.map((t) => ({ task: t, copies: [t] })));

	// Bulk selection state (available on any multi-row task list when not rendered bare).
	let selectMode = $state(false);
	let selected = $state<number[]>([]);
	let lastIdx = $state<number | null>(null);
	let bulkDue = $state('');
	let bulkBusy = $state(false);

	const selectableRows = $derived(
		rows.filter(({ task: t, copies }) => copies.length === 1 && (canCompleteTask(viewer, t) || canManageTask(viewer, t)))
	);
	const canBulk = $derived(!bare && by === 'title' && selectableRows.length > 1);
	const selectableIds = $derived(selectableRows.map(({ task: t }) => t.id));
	const selectedSet = $derived(new Set(selected));
	const activeSelected = $derived(selectableIds.filter((id) => selectedSet.has(id)));
	const allSelected = $derived(selectableIds.length > 0 && activeSelected.length === selectableIds.length);
	const canManageAnySelected = $derived(
		selectableRows.some(({ task: t }) => selectedSet.has(t.id) && canManageTask(viewer, t))
	);

	function toggleRow(id: number, checked: boolean, shiftKey: boolean) {
		const idx = selectableIds.indexOf(id);
		const next = new Set(activeSelected);
		if (shiftKey && lastIdx !== null && idx >= 0) {
			const [from, to] = [Math.min(lastIdx, idx), Math.max(lastIdx, idx)];
			for (let i = from; i <= to; i++) {
				if (checked) next.add(selectableIds[i]);
				else next.delete(selectableIds[i]);
			}
		} else if (checked) {
			next.add(id);
		} else {
			next.delete(id);
		}
		selected = [...next];
		lastIdx = idx;
	}

	function clearSelection() {
		selected = [];
		lastIdx = null;
		selectMode = false;
	}

	async function runBulk(op: 'done' | 'open' | 'in_progress' | 'drop' | 'due') {
		if (!activeSelected.length || bulkBusy) return;
		if (op === 'due' && !bulkDue) return;
		if (op === 'drop' && !confirm(`Drop ${activeSelected.length} selected ${activeSelected.length === 1 ? 'task' : 'tasks'}?`)) return;
		bulkBusy = true;
		try {
			const fd = new FormData();
			fd.set('op', op);
			fd.set('back', back);
			if (op === 'due') fd.set('due_date', bulkDue);
			for (const id of activeSelected) fd.append('id', String(id));
			const res = await fetch('/tasks/bulk', { method: 'POST', body: fd, headers: { accept: 'application/json' } });
			if (res.ok) {
				clearSelection();
				bulkDue = '';
				await invalidateAll();
			}
		} finally {
			bulkBusy = false;
		}
	}
</script>

{#snippet items()}
	{#each rows as { task: t, copies }}
		{@const stats = copies.length > 1 ? (groups?.get(t.group_id!) ?? { total: copies.length, done: 0 }) : null}
		{@const open = copies.find((x) => x.status === 'open')}
		{@const selectable = canBulk && !stats && (canCompleteTask(viewer, t) || canManageTask(viewer, t))}
		{@const meta: { text: string; href?: string }[] = [
			stats
				? { text: `${stats.done} of ${stats.total} done` }
				: show.includes('assignee') && by === 'title'
					? { text: t.assignee_id === viewer.id ? 'You' : t.assignee_name, href: `/people/${t.assignee_id}` }
					: null,
			show.includes('team') && t.team_name ? { text: t.team_name, href: t.team_id ? `/teams/${t.team_id}` : undefined } : null,
			show.includes('meeting') && t.meeting_title ? { text: `From ${t.meeting_title}`, href: t.meeting_id ? `/meetings/${t.meeting_id}` : undefined } : null
		].filter((x): x is { text: string; href?: string } => !!x)}
		{@const done = t.status === 'done'}
		<li class="task {open ? 'open' : t.status}" class:bulk-selected={selectedSet.has(t.id)}>
			{#if selectable && (selectMode || activeSelected.length > 0)}
				<input
					type="checkbox"
					class="task-select-box"
					aria-label="Select {t.title}"
					checked={selectedSet.has(t.id)}
					onclick={(e) => toggleRow(t.id, e.currentTarget.checked, e.shiftKey)}
				/>
			{/if}
			{#if stats}
				{@const label = `${stats.done} of ${stats.total} done`}
				<span class="ring" style="--p:{stats.total ? Math.round((100 * stats.done) / stats.total) : 0}%" role="img" aria-label={label} title={label}></span>
			{:else if t.status === 'dropped'}
				<span class="tick dropped" title="Dropped"></span>
			{:else if !canCompleteTask(viewer, t)}
				<span class="tick{done ? ' on' : ''}" title={done ? 'Done' : 'Only the assignee or an exec can mark it done'}></span>
			{:else}
				<form method="post" action="/tasks/{t.id}/status" class="inline">
					<input type="hidden" name="back" value={back} />
					<input type="hidden" name="status" value={done ? 'open' : 'done'} />
					<button class="tick{done ? ' on' : ''}" title={done ? 'Mark not done' : 'Mark done'} aria-label="Mark “{t.title}” {done ? 'not done' : 'done'}"></button>
				</form>
			{/if}
			<div class="task-main">
				<a href="/tasks/{t.id}{stats && t.assignee_id !== viewer.id ? '?all=1' : ''}" class="task-title">
					{by === 'assignee' ? (t.assignee_id === viewer.id ? 'You' : t.assignee_name) : t.title}
				</a>
				{#if meta.length > 0}
					<div class="task-meta">
						{#each meta as m}
							{#if m.href}<a href={m.href}>{m.text}</a>{:else}<span>{m.text}</span>{/if}
						{/each}
					</div>
				{/if}
			</div>
			{#if !stats && t.status === 'open'}
				{@const started = !!t.board_in_progress}
				{#if canCompleteTask(viewer, t)}
					<form method="post" action="/tasks/{t.id}/board-move" class="inline stage-form">
						<input type="hidden" name="back" value={back} />
						<input type="hidden" name="status" value={started ? 'open' : 'in_progress'} />
						<button class="stage{started ? ' on' : ''}" title={started ? 'Back to to do' : 'Mark in progress'}>{started ? 'In progress' : 'Start'}</button>
					</form>
				{:else if started}
					<span class="stage on">In progress</span>
				{/if}
			{/if}
			{#if open}<Due task={open} {today} />{/if}
			{#if removable && by === 'assignee' && canManageTask(viewer, t)}
				<form
					method="post"
					action="/tasks/{t.id}/remove"
					class="inline"
					data-confirm="Take {t.assignee_name} off this task? Their copy and its history are deleted; everyone else keeps theirs."
				>
					<input type="hidden" name="back" value={back} />
					<button class="icon-btn remove" title="Take {t.assignee_name} off this task" aria-label="Take {t.assignee_name} off this task">×</button>
				</form>
			{/if}
		</li>
	{/each}
{/snippet}

{#if bare}
	{@render items()}
{:else if !tasks.length}
	<Empty>{#if typeof empty === 'function'}{@render empty()}{:else}{empty}{/if}</Empty>
{:else}
	{#if canBulk}
		<div class="task-bulk-top">
			{#if selectMode || activeSelected.length > 0}
				<div class="task-bulk-bar card" role="region" aria-label="Bulk task actions">
					<div class="task-bulk-left">
						<label class="check small" style="margin: 0;">
							<input
								type="checkbox"
								checked={allSelected}
								onchange={(e) => (selected = e.currentTarget.checked ? [...selectableIds] : [])}
							/>
							<span>{activeSelected.length ? `${activeSelected.length} selected` : 'Select all'}</span>
						</label>
						<button type="button" class="link-btn small" onclick={clearSelection}>Cancel</button>
					</div>
					{#if activeSelected.length > 0}
						<div class="task-bulk-actions">
							<button type="button" class="btn small primary" disabled={bulkBusy} onclick={() => runBulk('done')}>Mark done</button>
							<button type="button" class="btn small" disabled={bulkBusy} onclick={() => runBulk('in_progress')}>In progress</button>
							{#if canManageAnySelected}
								<div class="task-bulk-due">
									<input type="date" bind:value={bulkDue} aria-label="New due date" disabled={bulkBusy} />
									<button type="button" class="btn small" disabled={bulkBusy || !bulkDue} onclick={() => runBulk('due')}>Move due</button>
								</div>
								<button type="button" class="btn small danger" disabled={bulkBusy} onclick={() => runBulk('drop')}>Drop</button>
							{/if}
						</div>
					{/if}
				</div>
			{:else}
				<button type="button" class="link-btn small task-select-trigger" onclick={() => (selectMode = true)}>Select</button>
			{/if}
		</div>
	{/if}
	<ul class="tasks">{@render items()}</ul>
{/if}

<style>
	.task-bulk-top {
		display: flex;
		justify-content: flex-end;
		margin: -6px 0 6px;
	}
	.task-select-trigger {
		color: var(--muted);
	}
	.task-bulk-bar {
		width: 100%;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
		padding: 10px 12px;
	}
	.task-bulk-left {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.task-bulk-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.task-bulk-due {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.task-bulk-due input {
		width: auto;
		min-height: 30px;
		padding: 3px 8px;
		font-size: 13px;
	}
	.task-select-box {
		flex: none;
		margin: 0 2px 0 0;
		cursor: pointer;
	}
	:global(.task.bulk-selected) {
		background: color-mix(in srgb, var(--accent) 9%, transparent);
	}
</style>
