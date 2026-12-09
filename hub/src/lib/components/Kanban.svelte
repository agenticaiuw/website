<script lang="ts">
	import { kanban } from '$lib/actions.js';
	import { BOARD_STATUSES, boardTaskHref, type BoardTask } from '$lib/tasks';
	import { formatDate } from '$lib/dates';
	import { isExec } from '$lib/perm';
	import type { TaskRow, Viewer } from '$lib/types';
	import MoveCard from './MoveCard.svelte';

	let { tasks, legacy, viewer, today, back }: { tasks: BoardTask[]; legacy: TaskRow[]; viewer: Viewer; today: string; back: string } = $props();
</script>

<div class="kanban" tabindex="0" role="region" aria-label="Task board" use:kanban>
	{#each BOARD_STATUSES as [status, label]}
		{@const shared = tasks.filter((t) => t.status === status)}
		{@const rows = legacy.filter((t) => (t.status === 'open' && t.board_in_progress ? 'in_progress' : t.status) === status)}
		<section class="kanban-column" data-board-stage={status}>
			<h3 class="section-title">{label} <span class="count">{shared.length + rows.length}</span></h3>
			<ul class="board-list">
				{#each shared as t (t.id)}
					{@const href = boardTaskHref(t.id)}
					{@const claim = !t.is_assigned && viewer.teamIds.has(t.team_id) && t.status !== 'done' && t.status !== 'dropped'}
					{@const movable = isExec(viewer) || !!t.is_mine || (!t.is_assigned && viewer.teamIds.has(t.team_id))}
					{@const assignee = t.responsible_people || (t.is_assigned ? 'No one active' : 'Unassigned')}
					<li id="board-task-{t.id}" class="card board-card" draggable={movable ? 'true' : undefined} data-board-draggable={movable ? '' : undefined}>
						<div class="task-title-line">
							{#if t.status === 'done'}
								{#if movable}<MoveCard action="{href}?/move" status="done" title={t.title} version={t.version} {back} />{:else}<span class="tick on done-mark" role="img" aria-label="Done"></span>{/if}
							{/if}<a class="task-title" {href}>{t.title}</a>
						</div>
						<div class="card-meta kb-meta">
							<span>Due {formatDate(t.due_date, today)}</span>
							<span>{assignee}</span>
							{#if t.subteams}<span>{t.subteams}</span>{/if}
						</div>
						{#if claim}
							<div class="card-actions">
								<form method="post" action="{href}?/claim" class="inline"><input type="hidden" name="back" value={back} /><button class="btn small">Take it</button></form>
							</div>
						{/if}
						{#if movable && t.status !== 'done'}<MoveCard action="{href}?/move" status={t.status} title={t.title} version={t.version} {back} />{/if}
					</li>
				{/each}
				{#each rows as t (t.id)}
					{@const mine = isExec(viewer) || t.assignee_id === viewer.id}
					<li class="card board-card" draggable={mine ? 'true' : undefined} data-board-draggable={mine ? '' : undefined}>
						<div class="task-title-line">
							{#if t.status === 'done'}
								{#if mine}<MoveCard action="/tasks/{t.id}?/boardMove" status="done" title={t.title} {back} />{:else}<span class="tick on done-mark" role="img" aria-label="Done"></span>{/if}
							{/if}<a class="task-title" href="/tasks/{t.id}">{t.title}</a>
						</div>
						<div class="card-meta kb-meta">
							<span>Due {formatDate(t.due_date, today)}</span>
							<span>{t.assignee_id === viewer.id ? 'You' : t.assignee_name}</span>
						</div>
						{#if t.status !== 'done' && mine}<MoveCard action="/tasks/{t.id}?/boardMove" {status} title={t.title} {back} />{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/each}
</div>

<style>
	.kb-meta { display: flex; flex-direction: column; gap: 2px; }
</style>
