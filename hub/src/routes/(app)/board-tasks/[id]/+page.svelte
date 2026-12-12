<script lang="ts">
	import { BOARD_STATUSES, boardTaskHref } from '$lib/tasks';
	import Backlinks from '$lib/components/Backlinks.svelte';
	import BoardTaskForm from '$lib/components/BoardTaskForm.svelte';
	import Field from '$lib/components/Field.svelte';
	import Markdown from '$lib/components/Markdown.svelte';
	import MoveCard from '$lib/components/MoveCard.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { formatDate, formatTimestamp } from '$lib/dates';
	import { isExec } from '$lib/perm';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const v = $derived(data.viewer);
	const task = $derived(data.task);
	const href = $derived(boardTaskHref(task.id));
	const canMove = $derived(isExec(v) || !!task.is_mine || (!task.is_assigned && v.teamIds.has(task.team_id)));
</script>

<PageHead title={task.title}>
	{#snippet sub()}<a href="/teams/{task.team_id}">{task.team_name}</a>{/snippet}
</PageHead>
<div class="grid-2 wide-left">
	<section class="stack">
		<dl class="facts card">
			<div>
				<dt>Status</dt>
				<dd>
					<!-- Whoever can move the card changes its status right here; everyone else reads it. -->
					<span class="task-title-line"
						>{#if canMove}<MoveCard action="{href}?/move" status={task.status} title={task.title} back={href} version={task.version} />{:else if task.status === 'done'}<span
								class="tick on done-mark"
								role="img"
								aria-label="Done"
								title="Done"
							></span>{:else}{BOARD_STATUSES.find(([status]) => status === task.status)?.[1]}{/if}</span
					>
				</dd>
			</div>
			<div><dt>Due</dt><dd>{formatDate(task.due_date, data.today)}</dd></div>
			<div>
				<dt>Assigned to</dt>
				<dd>
					{#if data.assignedPeopleList.length || data.assignedSubteamsList.length}
						{#each data.assignedPeopleList as p, i}{#if i}{', '}{/if}<a href="/people/{p.id}">{p.name}</a>{/each}{#if data.assignedPeopleList.length && data.assignedSubteamsList.length}{' · '}{/if}{#each data.assignedSubteamsList as s, i}{#if i}{', '}{/if}<a href="/teams/{task.team_id}?subteam={s.id}">{s.name}</a>{/each}
					{:else}
						Unassigned
					{/if}
				</dd>
			</div>
			{#if data.githubItems.length > 0}
				<div>
					<dt>GitHub</dt>
					<dd>
						{#each data.githubItems as g, i (`${g.repo}#${g.number}`)}{#if i}{', '}{/if}<a href={g.html_url} target="_blank" rel="noopener noreferrer">{g.repo.split('/').pop()}#{g.number} ({g.state}) ↗</a>{/each}
					</dd>
				</div>
			{/if}
		</dl>
		{#if !task.is_assigned && v.teamIds.has(task.team_id) && ['open', 'in_progress'].includes(task.status)}
			<form method="post" action="{href}?/claim" class="inline"><input type="hidden" name="back" value={href} /><button class="btn">Take it</button></form>
		{/if}
		<Markdown text={task.details} empty="No details." />
		{#if data.manager || task.created_by === v.id}
			<details>
				<summary class="link-btn">Edit task</summary>
				<BoardTaskForm
					action="{href}?/edit"
					due={task.due_date}
					{task}
					members={data.members}
					subteams={data.subteams}
					assignedPeople={data.assignedPeople}
					assignedSubteams={data.assignedSubteams}
				/>
			</details>
		{/if}
	</section>
	<section class="stack">
		<h2 class="section-title">Activity</h2>
		{#if data.activity.length}
			<ol class="timeline">
				{#each data.activity as a, i (i)}
					<li class="ev">
						<div class="ev-head"><b><a href="/people/{a.member_id}">{a.name}</a></b> {a.kind}<time>{formatTimestamp(a.created_at, data.timeZone)}</time></div>
						{#if a.kind === 'comment'}<Markdown text={a.body} />{:else if a.body}<p>{a.body}</p>{/if}
					</li>
				{/each}
			</ol>
		{:else}
			<p class="empty">No activity yet.</p>
		{/if}
		<form class="stack" method="post" action="{href}?/comment">
			<Field label="Add a comment"><textarea name="body" rows={3} maxlength={5000} required></textarea></Field>
			<div><button class="btn">Comment</button></div>
		</form>
	</section>
</div>
<Backlinks items={data.backlinks} />
