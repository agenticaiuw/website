<script lang="ts">
	import { boardTaskHref, type BoardTask } from '$lib/tasks';
	import { isExec } from '$lib/perm';
	import type { Viewer } from '$lib/types';
	import { duePill } from '$lib/dates';

	/**
	 * Team board cards as task rows (Home, a person's page, a team's page): done circle, In progress toggle, due date.
	 * `bare` gives just the rows, for a list another component wraps; `team` is off where the page already names the team.
	 */
	let {
		tasks,
		viewer,
		today,
		back,
		bare = false,
		team = true
	}: { tasks: BoardTask[]; viewer: Viewer; today: string; back: string; bare?: boolean; team?: boolean } = $props();
</script>

{#snippet move(t: BoardTask, status: string, cls: string, label: string, title: string)}
	<form method="post" action="{boardTaskHref(t.id)}?/move" class="inline">
		<input type="hidden" name="back" value={back} />
		<input type="hidden" name="version" value={t.version} />
		<input type="hidden" name="status" value={status} />
		<button class={cls} {title} aria-label="{title}: {t.title}">{label}</button>
	</form>
{/snippet}

{#snippet items()}
	{#each tasks as t}
		{@const href = boardTaskHref(t.id)}
		{@const movable = isExec(viewer) || !!t.is_mine || (!t.is_assigned && viewer.teamIds.has(t.team_id))}
		{@const claim = !t.is_assigned && viewer.teamIds.has(t.team_id) && (t.status === 'open' || t.status === 'in_progress')}
		{@const active = t.status === 'open' || t.status === 'in_progress'}
		{@const p = duePill(t.due_date, active ? 'open' : t.status === 'done' ? 'done' : 'dropped', today)}
		<li id="board-task-{t.id}" class="task {active ? 'open' : t.status}">
			{#if movable}
				{@render move(t, t.status === 'done' || t.status === 'dropped' ? 'open' : 'done', `tick${t.status === 'done' ? ' on' : t.status === 'dropped' ? ' dropped' : ''}`, '', t.status === 'done' ? 'Mark not done' : t.status === 'dropped' ? 'Reopen task' : 'Mark done')}
			{:else}
				<span class="tick{t.status === 'done' ? ' on' : t.status === 'dropped' ? ' dropped' : ''}"></span>
			{/if}
			<div class="task-main">
				<a {href} class="task-title">{t.title}</a>
				<div class="task-meta">
					{#if team}<a href="/teams/{t.team_id}">{t.team_name}</a>{/if}
					{#if t.responsible_people}<span>{t.responsible_people}</span>{:else if !t.subteams}<span>Unassigned</span>{/if}
					{#if t.subteams}<span>{t.subteams}</span>{/if}
				</div>
			</div>
			{#if claim}<form method="post" action="{href}?/claim" class="inline"><input type="hidden" name="back" value={back} /><button class="stage">Take it</button></form>{/if}
			<span class="pill {p.cls}" title={p.title}>{p.text}</span>
		</li>
	{/each}
{/snippet}

{#if bare}
	{@render items()}
{:else if tasks.length}
	<ul class="tasks">{@render items()}</ul>
{/if}
