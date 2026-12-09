<script lang="ts">
	import { page } from '$app/state';
	import { backdropClose, opensDialog } from '$lib/actions.js';
	import KnowledgeFields from '$lib/components/KnowledgeFields.svelte';
	import Field from '$lib/components/Field.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { attendanceRate, pct, personTitles, teamTone, type PersonTeamRole } from '$lib/ui';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const totals = $derived(
		data.exec
			? data.rows.reduce((s, r) => ({ open: s.open + r.open, overdue: s.overdue + r.overdue, people: s.people + (r.overdue ? 1 : 0) }), { open: 0, overdue: 0, people: 0 })
			: { open: 0, overdue: 0, people: 0 }
	);
</script>

{#snippet teamTags(roles: PersonTeamRole[] = [])}
	{#if roles.length}
		<div class="p-teams">
			{#each roles as t (t.team_id)}
				<a href="/teams/{t.team_id}" class="tag {teamTone(t.team_name, t.team_kind)}" style="text-decoration: none;">{t.team_name}</a>
			{/each}
		</div>
	{:else}
		<span class="muted">—</span>
	{/if}
{/snippet}

{#if !data.exec}
	<PageHead title="People" />
	<ul class="roster">
		{#each data.roster as r (r.id)}
			{@const titles = personTitles(r.title, r.team_roles)}
			<li class="p-card">
				<div class="p-name-row">
					<a class="p-name-link" href="/people/{r.id}">{r.name}</a>
					{#if r.role === 'exec'}<span class="tag exec">Exec</span>{:else if r.is_lead}<span class="tag lead">Lead</span>{/if}
				</div>
				{#if titles.length}<div class="p-card-titles">{titles.join(' · ')}</div>{/if}
				{#if r.major}<div class="muted small">{r.major}</div>{/if}
				{#if r.team_roles.length}{@render teamTags(r.team_roles)}{/if}
			</li>
		{/each}
	</ul>
{:else}
	<PageHead title="People">
		{#snippet actions()}
			<button type="button" class="btn primary" aria-haspopup="dialog" aria-controls="add-people-dialog" data-members-dialog="add-people-dialog" use:opensDialog={'add-people-dialog'}>Add people</button>
		{/snippet}
	</PageHead>
	<dialog id="add-people-dialog" class="members-dialog" aria-labelledby="add-people-title" use:backdropClose>
		<div class="members-dialog-content stack">
			<header>
				<h2 id="add-people-title">Add people</h2>
				<form method="dialog"><button class="btn small">Close</button></form>
			</header>
			<form method="post" action="/people?/add" class="stack new-person">
				<div class="field-pair">
					<Field label="Full name"><input name="name" required maxlength={100} autocomplete="off" /></Field>
					<Field label="Email"><input type="email" name="email" required maxlength={200} autocomplete="off" /></Field>
				</div>
				<Field label="Team"><select name="team"><option value="">No team</option>{#each data.teams as t}<option value={String(t.id)}>{t.name}</option>{/each}</select></Field>
				<div><button class="btn primary small">Add</button></div>
			</form>
			<details class="disclose">
				<summary>Add many at once</summary>
				<form method="post" action="/people?/import" class="stack">
					<p class="hint">
						One per line: <code>Name, email</code>, with <code>, exec</code> on the end for execs.
					</p>
					<textarea name="lines" rows={6} required></textarea>
					<div><button class="btn primary">Add</button></div>
				</form>
			</details>
		</div>
	</dialog>

	<div class="stats">
		<div class="stat"><span class="stat-value">{data.rows.length}</span><span class="stat-label">People</span></div>
		<div class="stat"><span class="stat-value">{totals.open}</span><span class="stat-label">Open tasks</span></div>
		<div class="stat" class:bad={totals.overdue > 0}><span class="stat-value">{totals.overdue}</span><span class="stat-label">Overdue tasks</span></div>
		<div class="stat" class:bad={totals.people > 0}><span class="stat-value">{totals.people}</span><span class="stat-label">People with overdue work</span></div>
	</div>
	<div class="table-wrap">
		<table class="table board people-table">
			<thead>
				<tr>
					<th>Name</th>
					<th>Title(s)</th>
					<th>Teams</th>
					<th class="num">Open</th>
					<th class="num">Overdue</th>
					<th class="num">Done</th>
					<th class="num" title="Share of finished tasks done by their due date">On time</th>
					<th class="num" title="Meetings attended, not counting excused absences">Attendance</th>
				</tr>
			</thead>
			<tbody>
				{#each data.rows as r (r.id)}
					{@const titles = personTitles(r.title, r.team_roles)}
					<tr class={r.active ? '' : 'inactive'}>
						<td class="p-name-cell">
							<div class="p-name-row">
								<a class="p-name-link" href="/people/{r.id}">{r.name}</a>
								{#if r.role === 'exec'}<span class="tag exec">Exec</span>{:else if r.is_lead}<span class="tag lead">Lead</span>{/if}
								{#if !r.active}<span class="tag">Inactive</span>{/if}
							</div>
							<div class="muted small p-email">{r.email}</div>
							{#if r.major}<div class="muted small p-major">{r.major}</div>{/if}
						</td>
						<td class="p-title-cell">
							{#if titles.length}
								<div class="p-titles">
									{#each titles as ttl}<span class="p-title-text">{ttl}</span>{/each}
								</div>
							{:else}
								<span class="muted">—</span>
							{/if}
						</td>
						<td class="p-teams-cell small">{@render teamTags(r.team_roles)}</td>
						<td class="num"><a href="/tasks?assignee={r.id}">{r.open}</a></td>
						<td class="num{r.overdue ? ' bad' : ''}"><a href="/tasks?status=overdue&assignee={r.id}">{r.overdue}</a></td>
						<td class="num"><a href="/tasks?status=done&assignee={r.id}">{r.done}</a></td>
						<td class="num">{pct(r.on_time, r.done)}</td>
						<td class="num">
							<a href="/people/{r.id}">{attendanceRate(r)}</a>
							{#if r.marked > 0}<div class="muted small">{r.attended}/{r.marked - r.excused}</div>{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<p class="hint">
		<a href={data.showInactive ? '/people' : '/people?inactive=1'}>{data.showInactive ? 'Hide' : 'Show'} inactive people</a>
	</p>
{/if}

{#if data.boardField}
	<details class="disclose" style="margin-top: 24px;" open={page.url.searchParams.get('field') === 'board' || !!form}>
		<summary>Website board members</summary>
		<KnowledgeFields field={data.boardField} here="/people" live={data.live} result={form ?? null} />
	</details>
{/if}

<style>
	.people-table th.num, .people-table td.num { padding: 11px 10px; width: 1%; white-space: nowrap; }
	.people-table th:last-child, .people-table td:last-child { padding-right: 16px; }
	.p-name-cell { min-width: 195px; }
	.p-title-cell { min-width: 165px; }
	.p-teams-cell { min-width: 125px; }
	.p-name-row { display: flex; flex-wrap: nowrap; align-items: center; gap: 6px; }
	.p-name-link { font-weight: 500; white-space: nowrap; }
	.p-name-row .tag { margin-left: 0; flex: none; }
	.p-email { overflow-wrap: break-word; }
	.p-major { overflow-wrap: normal; word-break: normal; }
	.p-card { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; }
	.p-card-titles { font-size: 13px; color: var(--fg); line-height: 1.35; }
	.p-teams { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
	.p-teams .tag { margin-left: 0; }
	.p-titles { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
	.p-title-text { font-size: 13.5px; color: var(--fg); line-height: 1.35; overflow-wrap: normal; word-break: normal; }
</style>
