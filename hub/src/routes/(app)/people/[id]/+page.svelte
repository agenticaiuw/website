<script lang="ts">
	import BoardTaskList from '$lib/components/BoardTaskList.svelte';
	import Field from '$lib/components/Field.svelte';
	import Markdown from '$lib/components/Markdown.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import TaskList from '$lib/components/TaskList.svelte';
	import { formatDate } from '$lib/dates';
	import { isExec, isOwner } from '$lib/perm';
	import { attendanceRate, pct } from '$lib/ui';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const v = $derived(data.viewer), p = $derived(data.person), back = $derived(`/people/${p.id}`);
	let editing = $state(false);

	type Part = { text: string; github?: boolean; linkedin?: boolean; teams?: boolean };
	const parts = $derived(
		([
			(isExec(v) || data.self) && p.email ? { text: p.email } : null,
			p.major ? { text: p.major } : null,
			p.discord ? { text: `Discord: ${p.discord}` } : null,
			p.github ? { text: p.github, github: true } : null,
			p.linkedin ? { text: p.linkedin, linkedin: true } : null,
			data.memberships.length ? { text: '', teams: true } : null
		] as (Part | null)[]).filter((x): x is Part => !!x)
	);
	const hasWork = $derived(data.open.length > 0 || data.closed.length > 0 || data.shared.length > 0 || data.writtenUpdates.length > 0 || data.meetingMentions.length > 0);
	const hasAside = $derived(data.meetings.length > 0);
</script>

<PageHead eyebrow={p.title || (isOwner(p) ? 'Owner' : p.role === 'exec' ? 'Exec' : 'Member')} title={p.name} sub={parts.length ? sub : undefined}>
	{#snippet actions()}
		{#if data.canEdit}<button type="button" class="btn" onclick={() => (editing = !editing)}>{editing ? 'Done' : 'Edit'}</button>{/if}
		{#if isExec(v)}<a class="btn primary" href="/tasks/new?assignee={p.id}">Assign task</a>{/if}
	{/snippet}
</PageHead>

{#snippet sub()}
	{#each parts as part, i}{#if i}{' · '}{/if}{#if part.github}<span class="nowrap">GitHub: <a href="https://github.com/{encodeURIComponent(part.text)}" rel="noopener">{part.text}</a></span>{:else if part.linkedin}<span class="nowrap"><a href={part.text} target="_blank" rel="noopener noreferrer">LinkedIn ↗</a></span>{:else if part.teams}{#each data.memberships as t, j}{#if j}{', '}{/if}<a href="/teams/{t.id}">{t.name}</a>{#if t.is_lead || t.team_title}{' '}({[t.is_lead && 'lead', t.team_title].filter(Boolean).join(', ')}){/if}{/each}{:else}{part.text}{/if}{/each}
{/snippet}

{#if isExec(v) || data.self}
	<div class="stats">
		<div class="stat"><span class="stat-value">{p.open}</span><span class="stat-label">Open</span></div>
		<div class="stat" class:bad={p.overdue > 0}><span class="stat-value">{p.overdue}</span><span class="stat-label">Overdue</span></div>
		<div class="stat"><span class="stat-value">{pct(p.on_time, p.done)}</span><span class="stat-label">On time ({p.done} done)</span></div>
		<div class="stat"><span class="stat-value">{attendanceRate(p)}</span><span class="stat-label">Attendance</span></div>
	</div>
{/if}

{#if editing && data.canEdit}
	<div class="person-edit-grid">
		<form method="post" action="/people/{p.id}" class="card stack">
			<h2 class="section-title" style="margin: 0;">Profile</h2>
			<div class="person-fields-2">
				<Field label="Name"><input name="name" required maxlength={100} value={p.name} /></Field>
				<Field label="Email"><input type="email" name="email" required maxlength={200} value={p.email} /></Field>
				{#if !data.onBoard}<Field label="Title"><input name="title" maxlength={60} value={p.title} /></Field>{/if}
				<Field label="Major"><input name="major" maxlength={120} value={p.major ?? ''} /></Field>
				<Field label="Discord"><input name="discord" maxlength={100} value={p.discord} /></Field>
				<Field label="GitHub"><input name="github" maxlength={100} value={p.github} /></Field>
			</div>
			<Field label="LinkedIn"><input name="linkedin" type="url" maxlength={300} value={p.linkedin} /></Field>
			{#if data.rolesOk}
				<fieldset class="field">
					<legend class="label">Role</legend>
					<div class="seg full">
						<label><input type="radio" name="role" value="member" checked={p.role === 'member'} /><span>Member</span></label>
						<label><input type="radio" name="role" value="exec" checked={p.role === 'exec'} /><span>Exec</span></label>
					</div>
				</fieldset>
			{/if}
			<label class="check"><input type="checkbox" name="active" value="1" checked={!!p.active} /> Active</label>
			<div><button class="btn primary">Save</button></div>
		</form>

		{#if isExec(v) && data.memberships.length > 0}
			<section class="card stack">
				<h2 class="section-title" style="margin: 0;">Teams</h2>
				<div class="team-role-list">
					{#each data.memberships as t (t.id)}
						<div class="team-role-item">
							<form method="post" action="/teams/{t.id}?/editMember" class="team-role-form">
								<input type="hidden" name="member" value={p.id} />
								<input type="hidden" name="back" value={back} />
								<div class="team-role-head">
									<a href="/teams/{t.id}" class="team-role-name">{t.name}</a>
									<button class="link-btn small danger-text" formaction="/teams/{t.id}?/removeMember">Remove</button>
								</div>
								<div class="team-role-controls">
									<input name="title" maxlength={60} value={t.team_title} placeholder="Role title" aria-label="Role title on {t.name}" />
									{#if p.role !== 'exec'}
										<input type="hidden" name="boxes" value={[t.kind !== 'exec' && 'lead', 'page'].filter(Boolean).join(',')} />
										{#if t.kind !== 'exec'}<label class="check"><input type="checkbox" name="lead" value="1" checked={!!t.is_lead} /> Lead</label>{/if}
										<label class="check"><input type="checkbox" name="page" value="1" checked={!!t.can_manage_page} /> Page editor</label>
									{/if}
									<button class="btn small">Save</button>
								</div>
							</form>
						</div>
					{/each}
				</div>
			</section>
		{/if}
	</div>
{/if}

<div class:grid-2={hasWork && hasAside} class:wide-left={hasWork && hasAside}>
	{#if hasWork}
		<section class="stack">
			{#if data.open.length > 0}<div><h2 class="section-title">Open tasks <span class="count">{data.open.length}</span></h2><TaskList tasks={data.open} today={data.today} viewer={v} show={['team', 'meeting']} {back} /></div>{/if}
			{#if data.shared.length > 0}<div><h2 class="section-title">Team tasks <span class="count">{data.shared.length}</span></h2><BoardTaskList tasks={data.shared} viewer={v} today={data.today} {back} /></div>{/if}
			{#if data.closed.length > 0}<div><h2 class="section-title">Completed <span class="count">{data.closed.length}</span></h2><TaskList tasks={data.closed} today={data.today} viewer={v} show={['team', 'meeting']} {back} /></div>{/if}
			{#if data.writtenUpdates.length > 0}
				<div>
					<h2 class="section-title">Written updates</h2>
					<div class="stack">
						{#each data.writtenUpdates as u (u.meeting_id)}
							<div class="card stack" style="gap: 8px;">
								<p style="margin: 0; font-weight: 600;"><a href="/meetings/{u.meeting_id}#updates">{u.meeting_title}</a><span class="muted"> · {formatDate(u.meeting_date, data.today)}</span></p>
								<Markdown text={u.body} />
							</div>
						{/each}
					</div>
				</div>
			{/if}
			{#if data.meetingMentions.length > 0}
				<div>
					<h2 class="section-title">Mentioned in meetings</h2>
					<div class="stack">
						{#each data.meetingMentions as mn}
							<div class="card stack" style="gap: 6px;">
								<p style="margin: 0; font-size: 0.84rem;" class="muted"><a href="/meetings/{mn.meeting_id}#agenda">{mn.meeting_title}</a> · {formatDate(mn.meeting_date, data.today)}</p>
								<Markdown text={mn.line} />
							</div>
						{/each}
					</div>
				</div>
			{/if}
		</section>
	{/if}

	{#if hasAside}
		<aside class="stack">
			<div>
				<h2 class="section-title">Meetings</h2>
				<ul class="att-list">
					{#each data.meetings as m}
						<li><a href="/meetings/{m.id}">{m.title} <span class="muted">· {formatDate(m.date, data.today)}</span></a><span class="pill att-{m.status}">{m.status}</span></li>
					{/each}
				</ul>
			</div>
		</aside>
	{/if}

	{#if !hasWork && !hasAside && !editing}<p class="hint">No tasks or meeting activity yet.</p>{/if}
</div>

<style>
	.person-edit-grid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 24px; align-items: start; margin-bottom: 28px; }
	.person-fields-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
	.team-role-list, .team-role-form { display: flex; flex-direction: column; gap: 10px; }
	.team-role-item { padding-top: 12px; border-top: 1px solid var(--line); }
	.team-role-item:first-child { padding-top: 0; border-top: 0; }
	.team-role-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
	.team-role-name { font-weight: 600; text-decoration: none; }
	.team-role-name:hover { text-decoration: underline; }
	.team-role-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
	.team-role-controls input:not([type='checkbox']) { flex: 1 1 140px; min-width: 0; min-height: 34px; padding: 5px 10px; font-size: 14px; }
	:global(.danger-text) { color: var(--danger, #f87171) !important; }
	@media (max-width: 960px) { .person-edit-grid { grid-template-columns: minmax(0, 1fr); } }
	@media (max-width: 600px) { .person-fields-2 { grid-template-columns: minmax(0, 1fr); } }
</style>
