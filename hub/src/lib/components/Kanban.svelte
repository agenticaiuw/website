<script lang="ts">
	import type { BoardTask } from '$lib/tasks';
	import type { TaskRow, Viewer } from '$lib/types';
	import { collapseTasks, type GroupStats } from '$lib/ui';
	import BoardTaskList from './BoardTaskList.svelte';
	import TaskList from './TaskList.svelte';

	type Stage = 'open' | 'done' | 'dropped';
	let {
		tasks,
		legacy,
		viewer,
		today,
		back,
		groups = undefined
	}: {
		tasks: BoardTask[];
		legacy: TaskRow[];
		viewer: Viewer;
		today: string;
		back: string;
		groups?: GroupStats;
	} = $props();

	let stage = $state<Stage>('open');

	const bucketed = $derived.by(() => {
		const sortDue = (a: { due: string }, b: { due: string }, desc: boolean) =>
			desc ? b.due.localeCompare(a.due) : a.due.localeCompare(b.due);
		const make = (st: Stage) => {
			const shared = tasks.filter((t) => (st === 'open' ? t.status === 'open' || t.status === 'in_progress' : t.status === st));
			const ind = collapseTasks(legacy.filter((t) => t.status === st), viewer.id);
			return [
				...shared.map((card) => ({ key: `b:${card.id}`, due: card.due_date, card, copies: [] as TaskRow[] })),
				...ind.map(({ task, copies }) => ({ key: `t:${task.id}`, due: task.due_date, card: null as BoardTask | null, copies }))
			].sort((a, b) => sortDue(a, b, st !== 'open'));
		};
		return { open: make('open'), done: make('done'), dropped: make('dropped') };
	});

	const tabs = $derived.by(() => {
		const base: { key: Stage; label: string; count: number }[] = [
			{ key: 'open', label: 'To do', count: bucketed.open.length },
			{ key: 'done', label: 'Done', count: bucketed.done.length }
		];
		if (bucketed.dropped.length > 0 || stage === 'dropped') {
			base.push({ key: 'dropped', label: 'Dropped', count: bucketed.dropped.length });
		}
		return base;
	});

	const activeItems = $derived(bucketed[stage]);
</script>

<section class="stack tk-wrap" aria-label="Team tasks">
	<div class="tk-bar">
		<div class="seg" role="tablist" aria-label="Task status">
			{#each tabs as t (t.key)}
				<button
					type="button"
					role="tab"
					class="tk-tab"
					aria-selected={stage === t.key}
					onclick={() => (stage = t.key)}
				>
					{t.label}{#if t.count > 0}{' '}({t.count}){/if}
				</button>
			{/each}
		</div>
	</div>

	{#if activeItems.length > 0}
		<ul class="tasks">
			{#each activeItems as item (item.key)}
				{#if item.card}
					<BoardTaskList bare team={false} tasks={[item.card]} {viewer} {today} {back} />
				{:else}
					<TaskList bare tasks={item.copies} {today} {viewer} show={['assignee']} {back} {groups} />
				{/if}
			{/each}
		</ul>
	{:else}
		<p class="empty">
			{stage === 'open' ? 'No open tasks.' : stage === 'done' ? 'No completed tasks yet.' : 'No dropped tasks.'}
		</p>
	{/if}
</section>

<style>
	.tk-wrap { gap: 14px; }
	.tk-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
	.tk-tab {
		border: 0;
		background: transparent;
		color: var(--muted);
		font: 500 13.5px/1.2 var(--sans);
		padding: 7px 14px;
		border-radius: 999px;
		cursor: pointer;
	}
	.tk-tab:hover { color: var(--fg); }
	.tk-tab[aria-selected='true'] {
		background: var(--raised);
		color: var(--fg);
		font-weight: 600;
		box-shadow: inset 0 0 0 1px var(--line-strong);
	}
</style>
