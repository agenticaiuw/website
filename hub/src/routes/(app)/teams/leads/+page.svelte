<script lang="ts">
	import Markdown from '$lib/components/Markdown.svelte';
	import MeetingList from '$lib/components/MeetingList.svelte';
	import MemberTags from '$lib/components/MemberTags.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import TaskList from '$lib/components/TaskList.svelte';
	import { formatTimestamp } from '$lib/dates';
	import { collapseTasks, dueParts } from '$lib/ui';
	import type { PageData } from './$types';

	/** The All Leads page, laid out like a team's: what is next first, then the document, then who is on it. */
	let { data }: { data: PageData } = $props();
	const v = $derived(data.viewer);
	const back = '/teams/leads';

	/** The all-lead meetings in the next 7 days; when there are none, the next one. */
	const comingUp = $derived.by(() => {
		const week = data.upcoming.filter((m) => m.date <= data.due);
		return week.length ? week : data.upcoming.slice(0, 1);
	});

	/** Open action items from the all-lead meetings: overdue, then the coming week, then the rest. A shared one shows once. */
	const openTasks = $derived(
		dueParts(data.today, data.due)
			.map(({ label, bad, has }) => ({ label, bad, items: collapseTasks(data.tasks.filter((t) => has(t.due_date)), v.id) }))
			.filter((p) => p.items.length > 0)
	);
</script>

<PageHead eyebrow="Team workspace" title="All Leads" />

<div class="stack">
	{#if comingUp.length > 0 || openTasks.length > 0}
		<div class="leads-next">
			{#if comingUp.length > 0}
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
							<TaskList bare tasks={item.copies} today={data.today} viewer={v} show={['assignee']} {back} groups={data.groups} />
						{/each}
					</ul>
				</section>
			{/each}
		</div>
	{/if}

	{#if data.doc}
		<article class="card handbook" id="about">
			<header class="leads-doc-head">
				<div>
					<h2 class="section-title">All Leads knowledge base</h2>
					{#if data.doc.edited_at && data.doc.editor}
						<p class="hint" style="margin: 2px 0 0;">Last committed by {data.doc.editor}, {formatTimestamp(data.doc.edited_at, data.zone)}</p>
					{/if}
				</div>
				{#if data.doc.editable}<a class="btn small" href="/handbook/{data.doc.slug}?edit">Edit</a>{/if}
			</header>
			<Markdown text={data.doc.body} empty="Nothing here yet." />
		</article>
	{/if}

	<section class="card stack">
		<h2 class="section-title">Roster <span class="count">{data.roster.length}</span></h2>
		<p class="hint">Everyone marked Lead on a team, and the execs.</p>
		<ul class="team-members">
			{#each data.roster as m (m.id)}
				<li>
					<a href="/people/{m.id}">{m.name}</a>
					<MemberTags m={{ title: m.leads, role: m.role, is_lead: 1 }} />
					<span class="hint">{m.available_hours == null ? 'Hours not set' : `${m.available_hours} h/week`}</span>
				</li>
			{/each}
		</ul>
	</section>
</div>

<style>
	.leads-next { display: grid; gap: 28px; margin-bottom: 14px; }
	.leads-next .section-title { margin: 0 0 10px; }
	.leads-doc-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
	.leads-doc-head .section-title { margin: 0; min-width: 0; overflow-wrap: anywhere; }
	/* The name wraps and the hours stay on its right, as on a team's roster. */
	.team-members li { flex-wrap: wrap; }
</style>
