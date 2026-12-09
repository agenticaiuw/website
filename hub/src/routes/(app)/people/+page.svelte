<script lang="ts">
	import { page } from '$app/state';
	import { backdropClose, opensDialog } from '$lib/actions.js';
	import KnowledgeFields from '$lib/components/KnowledgeFields.svelte';
	import Field from '$lib/components/Field.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { isOwner } from '$lib/perm';
	import { attendanceRate, pct, teamTone, type BoardPerson, type PersonTeamRole } from '$lib/ui';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const totals = $derived(
		data.exec
			? data.rows.reduce((s, r) => ({ open: s.open + r.open, overdue: s.overdue + r.overdue, people: s.people + (r.overdue ? 1 : 0) }), { open: 0, overdue: 0, people: 0 })
			: { open: 0, overdue: 0, people: 0 }
	);

	let editPerson = $state<BoardPerson | null>(null);
	let titleDialog = $state<HTMLDialogElement | null>(null);

	function openEditTitles(person: BoardPerson) {
		editPerson = person;
		requestAnimationFrame(() => titleDialog?.showModal());
	}

	function personTitles(clubTitle: string, roles: PersonTeamRole[] = []): string[] {
		const out: string[] = [];
		const c = clubTitle.trim();
		if (c) out.push(c);
		for (const tr of roles) {
			const t = tr.title.trim();
			if (t && t.toLowerCase() !== c.toLowerCase()) out.push(roles.length > 1 ? `${t} (${tr.team_name})` : t);
		}
		return out;
	}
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
			<li>
				<div class="p-roster-main">
					<a href="/people/{r.id}">{r.name}</a>
					{#if r.is_owner}<span class="tag exec">Owner</span>{:else if r.role === 'exec'}<span class="tag exec">Exec</span>{:else if r.is_lead}<span class="tag lead">Lead</span>{/if}
					{#each titles as ttl}<span class="tag">{ttl}</span>{/each}
					{#if r.major}<span class="muted small">{r.major}</span>{/if}
				</div>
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

	<dialog id="edit-titles-dialog" class="members-dialog" aria-labelledby="edit-titles-title" bind:this={titleDialog} use:backdropClose onclose={() => (editPerson = null)}>
		{#if editPerson}
			{@const ep = editPerson}
			<div class="members-dialog-content stack">
				<header>
					<h2 id="edit-titles-title">{ep.name}</h2>
					<form method="dialog"><button class="btn small">Close</button></form>
				</header>
				<form method="post" action="/people?/editTitles" class="stack">
					<input type="hidden" name="member_id" value={ep.id} />
					<Field label="Club title">
						<input name="title" maxlength={80} value={ep.title} />
					</Field>
					{#if (ep.team_roles ?? []).length > 0}
						<div class="stack" style="gap: 10px;">
							{#each ep.team_roles ?? [] as tr (tr.team_id)}
								<div class="p-edit-team">
									<Field label="{tr.team_name} title">
										<input name="team_title_{tr.team_id}" maxlength={80} value={tr.title} />
									</Field>
									{#if ep.role !== 'exec' && tr.team_kind !== 'exec'}
										<input type="hidden" name="team_lead_present_{tr.team_id}" value="1" />
										<label class="check"><input type="checkbox" name="team_lead_{tr.team_id}" value="1" checked={!!tr.is_lead} /> Lead</label>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
					<div><button class="btn primary">Save</button></div>
				</form>
			</div>
		{/if}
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
					<th>Title</th>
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
					{@const canEditRow = !r.is_owner || isOwner(data.viewer)}
					<tr class={r.active ? '' : 'inactive'}>
						<td>
							<div class="p-name-row">
								<a href="/people/{r.id}">{r.name}</a>
								{#if r.is_owner}<span class="tag exec">Owner</span>{:else if r.role === 'exec'}<span class="tag exec">Exec</span>{:else if r.is_lead}<span class="tag lead">Lead</span>{/if}
								{#if !r.active}<span class="tag">Inactive</span>{/if}
							</div>
							<div class="muted small">{r.email}</div>
							{#if r.major}<div class="muted small">{r.major}</div>{/if}
						</td>
						<td class="p-title-cell">
							<div class="p-title-wrap">
								{#if titles.length}
									<div class="p-titles">
										{#each titles as ttl}<span class="p-title-text">{ttl}</span>{/each}
									</div>
								{:else}
									<span class="muted">—</span>
								{/if}
								{#if canEditRow}
									<button type="button" class="link-btn small p-edit-btn" onclick={() => openEditTitles(r)}>Edit</button>
								{/if}
							</div>
						</td>
						<td class="small">{@render teamTags(r.team_roles)}</td>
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
	.p-name-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
	.p-name-row .tag { margin-left: 0; }
	.p-roster-main { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
	.p-roster-main .tag { margin-left: 0; }
	.p-teams { display: flex; flex-wrap: wrap; gap: 4px; }
	.p-teams .tag { margin-left: 0; }
	.p-title-wrap { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
	.p-titles { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	.p-title-text { font-size: 13.5px; color: var(--fg); line-height: 1.35; }
	.p-edit-btn { flex: none; opacity: 0.65; }
	tr:hover .p-edit-btn, .p-edit-btn:focus-visible { opacity: 1; }
	.p-edit-team { display: grid; gap: 6px; padding-top: 8px; border-top: 1px solid var(--line); }
</style>
