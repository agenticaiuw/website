<script lang="ts">
	import { page } from '$app/state';
	import { backdropClose, opensDialog } from '$lib/actions.js';
	import KnowledgeFields from '$lib/components/KnowledgeFields.svelte';
	import Field from '$lib/components/Field.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { attendanceRate, pct } from '$lib/ui';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const totals = $derived(
		data.exec
			? data.rows.reduce((s, r) => ({ open: s.open + r.open, overdue: s.overdue + r.overdue, people: s.people + (r.overdue ? 1 : 0) }), { open: 0, overdue: 0, people: 0 })
			: { open: 0, overdue: 0, people: 0 }
	);
	const teamIdByName = $derived(new Map(data.teams.map((t) => [t.name, t.id])));
	const splitTeams = (names: string | null) =>
		(names ?? '')
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean);
</script>

{#snippet teamLinks(names: string | null)}
	{@const list = splitTeams(names)}
	{#if list.length}
		{#each list as name, i}{#if i}{', '}{/if}{#if teamIdByName.has(name)}<a href="/teams/{teamIdByName.get(name)}">{name}</a>{:else}{name}{/if}{/each}
	{:else}
		<span class="muted">—</span>
	{/if}
{/snippet}

{#if !data.exec}
	<PageHead title="People" />
	<ul class="roster">
		{#each data.roster as r}
			{@const meta = [r.title, r.role === 'exec' && 'Exec', r.major].filter(Boolean).join(' · ')}
			<li>
				<a href="/people/{r.id}">{r.name}</a>
				<span class="muted">
					{meta}{#if meta && r.team_names}{' · '}{/if}{#if r.team_names}{@render teamLinks(r.team_names)}{/if}
				</span>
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
						One per line: <code>Name, email</code>, with <code>, exec</code> on the end for execs. Anyone already on the roster is updated, not duplicated. Put people on teams from each team's page.
					</p>
					<textarea name="lines" rows={6} placeholder={'Bucky Badger, bucky@wisc.edu\nAva Chen, achen@wisc.edu, exec'} required></textarea>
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
		<table class="table board">
			<thead>
				<tr>
					<th>Name</th>
					<th>Teams</th>
					<th class="num">Open</th>
					<th class="num">Overdue</th>
					<th class="num">Done</th>
					<th class="num" title="Share of finished tasks done by their due date">On time</th>
					<th class="num" title="Meetings attended, not counting excused absences">Attendance</th>
				</tr>
			</thead>
			<tbody>
				{#each data.rows as r}
					<tr class={r.active ? '' : 'inactive'}>
						<td>
							<a href="/people/{r.id}">{r.name}</a>
							{#if r.is_owner}<span class="tag exec">Owner</span>{:else if r.role === 'exec'}<span class="tag exec">Exec</span>{/if}
							{#if r.title}<span class="tag">{r.title}</span>{/if}
							{#if !r.active}<span class="tag">Inactive</span>{/if}
							<div class="muted small">{r.email}</div>
							{#if r.major}<div class="muted small">{r.major}</div>{/if}
						</td>
						<td class="small">{@render teamLinks(r.team_names)}</td>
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
