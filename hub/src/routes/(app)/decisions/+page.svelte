<script lang="ts">
	import { goto } from '$app/navigation';
	import Field from '$lib/components/Field.svelte';
	import MemberSelect from '$lib/components/MemberSelect.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import WhenInput from '$lib/components/WhenInput.svelte';
	import { formatDate } from '$lib/dates';
	import { formatVoteSummary, isPastDecision, isReviewDue, scopeLabel, statusLabel, type DecisionScope } from '$lib/decisions';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let showCreate = $state(false);
	let draftScope = $state<DecisionScope>('club');
	let draftTeamId = $state('');

	$effect(() => {
		if (data.openNew) showCreate = true;
		if (data.prefillTeam) {
			draftScope = 'team';
			draftTeamId = String(data.prefillTeam);
		} else if (!data.isExec && data.leadTeamIds.length > 0 && !draftTeamId) {
			draftScope = 'team';
			draftTeamId = String(data.leadTeamIds[0]);
		}
	});

	function tabHref(status: string, scope = data.scopeFilter, team = data.teamFilter) {
		const p = new URLSearchParams();
		if (status !== 'active') p.set('status', status);
		if (scope !== 'all') p.set('scope', scope);
		if (team) p.set('team', String(team));
		const qs = p.toString();
		return qs ? `/decisions?${qs}` : '/decisions';
	}

	const currentScopeVal = $derived(data.teamFilter ? `team:${data.teamFilter}` : data.scopeFilter);

	function onScopeChange(val: string) {
		if (val.startsWith('team:')) goto(tabHref(data.statusTab, 'team', Number(val.slice(5))));
		else goto(tabHref(data.statusTab, val as DecisionScope | 'all', 0));
	}
</script>

<PageHead title="Decisions">
	{#snippet actions()}
		{#if data.canCreate}
			<button type="button" class="btn primary" onclick={() => (showCreate = !showCreate)}>
				{showCreate ? 'Cancel' : 'Propose decision'}
			</button>
		{/if}
	{/snippet}
</PageHead>

{#if form?.error}<p class="callout bad" role="alert">{form.error}</p>{/if}

{#if showCreate && data.canCreate}
	<form method="post" action="?/create" class="card stack" style="margin-bottom: 18px;" data-sveltekit-reload>
		<Field label="Decision"><input type="text" name="title" maxlength="200" required placeholder="What are we deciding?" /></Field>
		<Field label="Your reason"><input type="text" name="vote_reason" maxlength="500" required placeholder="Why?" /></Field>
		<div class="dec-grid">
			<Field label="Scope">
				<select name="scope" bind:value={draftScope}>
					<option value="club">Club-wide</option>
					<option value="all_leads">All Leads</option>
					{#if data.isExec}<option value="exec">Exec Board</option>{/if}
					<option value="team">Team</option>
				</select>
			</Field>
			{#if draftScope === 'team'}
				<Field label="Team">
					<select name="team_id" bind:value={draftTeamId} required>
						<option value="">Choose team…</option>
						{#each data.teams as t (t.id)}<option value={String(t.id)}>{t.name}</option>{/each}
					</select>
				</Field>
			{/if}
			<Field label="Owner"><MemberSelect name="owner_id" members={data.people} selected={data.viewer.id} /></Field>
		</div>
		<details class="disclose">
			<summary>More details</summary>
			<div class="stack">
				<Field label="Details / rule"><textarea name="rule" rows="2" maxlength="4000"></textarea></Field>
				<Field label="Context"><textarea name="rationale" rows="2" maxlength="4000"></textarea></Field>
				<Field label="Review date"><WhenInput kind="date" name="review_on" label="Review date" /></Field>
			</div>
		</details>
		{#if data.isPresident}
			<label class="check"><input type="checkbox" name="president_immediate" value="1" /> Enforce immediately</label>
		{/if}
		<div class="dec-row">
			<button type="submit" class="btn primary">Save</button>
			<button type="button" class="btn ghost" onclick={() => (showCreate = false)}>Cancel</button>
		</div>
	</form>
{/if}

<div class="dec-bar">
	<nav class="seg" aria-label="Decision status">
		<a href={tabHref('active')} aria-current={data.statusTab === 'active' ? 'page' : undefined}>Active{#if data.counts.active}{' '}({data.counts.active}){/if}</a>
		<a href={tabHref('proposed')} aria-current={data.statusTab === 'proposed' ? 'page' : undefined}>Proposed{#if data.counts.proposed}{' '}({data.counts.proposed}){/if}</a>
		<a href={tabHref('past')} aria-current={data.statusTab === 'past' ? 'page' : undefined}>Past{#if data.counts.past}{' '}({data.counts.past}){/if}</a>
	</nav>
	<select class="dec-scope-sel" aria-label="Filter by scope" value={currentScopeVal} onchange={(e) => onScopeChange(e.currentTarget.value)}>
		<option value="all">All scopes</option>
		<option value="club">Club-wide</option>
		<option value="all_leads">All Leads</option>
		{#if data.isExec}<option value="exec">Exec Board</option>{/if}
		{#each data.teams.filter((t) => t.kind === 'project') as t (t.id)}
			<option value="team:{t.id}">{t.name}</option>
		{/each}
	</select>
</div>

{#if data.decisions.length === 0}
	<p class="empty">{data.statusTab === 'active' ? 'No active decisions.' : data.statusTab === 'proposed' ? 'No open proposals.' : 'No past decisions.'}</p>
{:else}
	<ul class="dec-list">
		{#each data.decisions as d (d.id)}
			{@const total = (d.agree_count ?? 0) + (d.tweak_count ?? 0) + (d.disagree_count ?? 0)}
			<li>
				<a class="card dec-item" class:past={isPastDecision(d.status)} href="/decisions/{d.id}">
					<div class="dec-top">
						<span class="dec-title">{d.title}</span>
						<div class="dec-badges">
							{#if d.status !== 'proposed'}<span class="pill" class:done={d.status === 'active'} class:overdue={d.status === 'rejected'}>{statusLabel(d.status)}</span>{/if}
							{#if isReviewDue(d, data.today)}<span class="pill today">Review due</span>{/if}
						</div>
					</div>
					{#if d.rule && d.rule.trim() !== d.title.trim()}
						<p class="dec-rule">{d.rule}</p>
					{/if}
					<div class="dec-meta">
						<span>{scopeLabel(d)}</span>
						{#if d.owner_name}<span>{d.owner_name}</span>{/if}
						{#if d.decided_on}<span>{formatDate(d.decided_on, data.today)}</span>{/if}
						{#if total > 0}<span class="dec-votes">{d.agree_count ?? 0} Yes · {d.tweak_count ?? 0} Refine · {d.disagree_count ?? 0} No</span>
						{:else if d.vote_summary}<span class="dec-votes">{formatVoteSummary(d.vote_summary)}</span>{/if}
					</div>
				</a>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.dec-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
	.dec-row { display: flex; gap: 8px; align-items: center; }
	.dec-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 16px; }
	.dec-scope-sel { width: auto; min-width: 140px; }
	.dec-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
	.dec-item { display: grid; gap: 5px; padding: 14px 18px; text-decoration: none; color: inherit; }
	.dec-item:hover { border-color: var(--line-strong); background: var(--raised); }
	.dec-item.past { opacity: 0.72; }
	.dec-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
	.dec-badges { display: flex; align-items: center; gap: 6px; flex: none; }
	.dec-title { font-weight: 600; font-size: 1rem; color: var(--fg); line-height: 1.35; }
	.dec-rule { margin: 0; font-size: 0.88rem; color: var(--muted); display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
	.dec-meta { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 0.8rem; color: var(--muted); }
	.dec-votes { margin-left: auto; color: var(--faint); font-variant-numeric: tabular-nums; }
</style>
