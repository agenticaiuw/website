<script lang="ts">
	import BoardTaskList from '$lib/components/BoardTaskList.svelte';
	import Field from '$lib/components/Field.svelte';
	import Markdown from '$lib/components/Markdown.svelte';
	import TaskList from '$lib/components/TaskList.svelte';
	import { formatDate } from '$lib/dates';
	import { isExec } from '$lib/perm';
	import { attendanceRate, pct, splitTitles } from '$lib/ui';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const v = $derived(data.viewer), p = $derived(data.person), back = $derived(`/people/${p.id}`);
	let editing = $state(false);
	let editTitles = $state<string[]>([]);
	let newTitle = $state('');
	const clubTitles = $derived(splitTitles(p.title));
	const isLead = $derived(data.memberships.some((t) => !!t.is_lead));

	$effect(() => {
		editTitles = splitTitles(p.title);
		newTitle = '';
	});

	function addEditTitle() {
		const clean = newTitle.trim();
		if (!clean) return;
		if (!editTitles.some((t) => t.toLowerCase() === clean.toLowerCase())) editTitles = [...editTitles, clean];
		newTitle = '';
	}

	function removeEditTitle(idx: number) {
		editTitles = editTitles.filter((_, i) => i !== idx);
	}
	const showEmail = $derived((isExec(v) || data.self) && !!p.email);
	const hasMeta = $derived(showEmail || !!p.major || !!p.discord || !!p.github || !!p.linkedin || data.memberships.length > 0);
	const hasWork = $derived(data.open.length > 0 || data.closed.length > 0 || data.shared.length > 0 || data.githubItems.length > 0 || data.writtenUpdates.length > 0 || data.meetingMentions.length > 0);
	const hasAside = $derived(data.meetings.length > 0);
</script>

<header class="detail-head">
	<div class="detail-head-main">
		<div>
			{#if clubTitles.length}<p class="eyebrow">{clubTitles.join(' · ')}</p>{/if}
			<div class="person-name-row">
				<h1>{p.name}</h1>
				{#if p.role === 'exec'}<span class="tag exec">Exec</span>{:else if isLead}<span class="tag lead">Lead</span>{/if}
			</div>
		</div>
		{#if data.canEdit || isExec(v)}
			<div class="actions">
				{#if data.canEdit}<button type="button" class="btn small" onclick={() => (editing = !editing)}>{editing ? 'Done' : 'Edit'}</button>{/if}
				{#if isExec(v)}<a class="btn small primary" href="/tasks/new?assignee={p.id}">Assign task</a>{/if}
			</div>
		{/if}
	</div>
	{#if hasMeta}
		<dl class="meta-list">
			{#if showEmail}<dt>Email</dt><dd>{p.email}</dd>{/if}
			{#if p.major}<dt>Major</dt><dd>{p.major}</dd>{/if}
			{#if p.discord}<dt>Discord</dt><dd>{p.discord}</dd>{/if}
			{#if p.github}<dt>GitHub</dt><dd><a href="https://github.com/{encodeURIComponent(p.github)}" rel="noopener">{p.github}</a></dd>{/if}
			{#if p.linkedin}<dt>LinkedIn</dt><dd><a href={p.linkedin} target="_blank" rel="noopener noreferrer">Profile ↗</a></dd>{/if}
			{#if data.memberships.length}
				<dt>{data.memberships.length === 1 ? 'Team' : 'Teams'}</dt>
				<dd>{#each data.memberships as t, j}{#if j}{', '}{/if}<a href="/teams/{t.id}">{t.name}</a>{#if t.is_lead || t.team_title}{' '}({[t.is_lead && 'lead', t.team_title].filter(Boolean).join(', ')}){/if}{/each}</dd>
			{/if}
		</dl>
	{/if}
</header>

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
		<form method="post" action="/people/{p.id}?/save" class="card stack">
			<h2 class="section-title" style="margin: 0;">Profile</h2>
			<div class="person-fields-2">
				<Field label="Name"><input name="name" required maxlength={100} value={p.name} /></Field>
				<Field label="Email"><input type="email" name="email" required maxlength={200} value={p.email} /></Field>
				<Field label="Major"><input name="major" maxlength={120} value={p.major ?? ''} /></Field>
				<Field label="Discord"><input name="discord" maxlength={100} value={p.discord} /></Field>
				<Field label="GitHub"><input name="github" maxlength={100} value={p.github} /></Field>
				<Field label="LinkedIn"><input name="linkedin" type="url" maxlength={300} value={p.linkedin} /></Field>
			</div>
			<div class="field">
				<span class="label">Titles</span>
				<input type="hidden" name="titles_present" value="1" />
				{#if editTitles.length}
					<div class="title-chips">
						{#each editTitles as ttl, idx (idx)}
							<span class="title-chip">
								<input type="hidden" name="title" value={ttl} />
								<span>{ttl}</span>
								<button type="button" class="title-chip-x" aria-label="Remove {ttl}" onclick={() => removeEditTitle(idx)}>×</button>
							</span>
						{/each}
					</div>
				{/if}
				<div class="title-add-row">
					<input
						type="text"
						name="title"
						maxlength={80}
						bind:value={newTitle}
						aria-label="Add title"
						onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addEditTitle(); } }}
					/>
					<button type="button" class="btn small" onclick={addEditTitle}>Add</button>
				</div>
			</div>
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
			<div class="person-form-foot">
				<button class="btn primary">Save</button>
				{#if data.canRemove}
					<button
						class="btn danger small"
						formaction="/people/{p.id}?/remove"
						formnovalidate
						onclick={(e) => {
							if (!confirm(`Permanently remove ${p.name} from the Hub? This deletes their account, team memberships, and assigned tasks.`)) e.preventDefault();
						}}
					>Remove from Hub</button>
				{/if}
			</div>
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
									<input name="title" maxlength={80} value={t.team_title} placeholder="Role title" aria-label="Role title on {t.name}" />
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
			{#if data.githubItems.length > 0}
				<div>
					<h2 class="section-title">GitHub <span class="count">{data.githubItems.length}</span></h2>
					<ul class="gh-list">
						{#each data.githubItems as g (`${g.repo}#${g.number}`)}
							<li>
								<a href={g.html_url} target="_blank" rel="noopener noreferrer" class="gh-row">
									<span class="gh-main">
										<span class="gh-title">{g.title}</span>
										<span class="hint">{g.repo.split('/').pop()}#{g.number} · {g.kind === 'pr' ? 'PR' : 'Issue'} · {formatDate(g.updated_at.slice(0, 10), data.today)}</span>
									</span>
									<span class="pill" class:done={g.state === 'merged'} class:overdue={g.state === 'closed'}>{g.draft && g.state === 'open' ? 'Draft' : g.state === 'merged' ? 'Merged' : g.state === 'open' ? 'Open' : 'Closed'}</span>
								</a>
							</li>
						{/each}
					</ul>
				</div>
			{/if}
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
	.person-name-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.person-name-row .tag { margin-left: 0; }
	.title-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
	.title-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; background: var(--surface-2); border: 1px solid var(--line-strong); font-size: 13px; color: var(--fg); }
	.title-chip-x { border: 0; background: none; color: var(--muted); cursor: pointer; padding: 0 2px; font-size: 15px; line-height: 1; }
	.title-chip-x:hover { color: var(--fg); }
	.title-add-row { display: flex; gap: 8px; align-items: center; }
	.title-add-row input { flex: 1; min-width: 0; }
	.person-edit-grid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 24px; align-items: start; margin-bottom: 28px; }
	.person-form-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
	.person-fields-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
	.team-role-list, .team-role-form { display: flex; flex-direction: column; gap: 10px; }
	.team-role-item { padding-top: 12px; border-top: 1px solid var(--line); }
	.team-role-item:first-child { padding-top: 0; border-top: 0; }
	.team-role-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
	.team-role-name { font-weight: 600; text-decoration: none; }
	.team-role-name:hover { text-decoration: underline; }
	.team-role-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
	.team-role-controls input:not([type='checkbox']) { flex: 1 1 140px; min-width: 0; min-height: 34px; padding: 5px 10px; font-size: 14px; }
	.gh-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; }
	.gh-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 9px 12px; border-radius: 10px; border: 1px solid var(--line); background: var(--surface); text-decoration: none; color: var(--fg); }
	.gh-row:hover { border-color: var(--line-strong); background: var(--raised); }
	.gh-main { display: grid; gap: 2px; min-width: 0; }
	.gh-title { font-weight: 500; font-size: 0.92rem; overflow-wrap: anywhere; }
	:global(.danger-text) { color: var(--danger, #f87171) !important; }
	@media (max-width: 960px) { .person-edit-grid { grid-template-columns: minmax(0, 1fr); } }
	@media (max-width: 600px) { .person-fields-2 { grid-template-columns: minmax(0, 1fr); } }
</style>
