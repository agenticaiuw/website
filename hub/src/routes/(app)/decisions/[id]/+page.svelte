<script lang="ts">
	import Backlinks from '$lib/components/Backlinks.svelte';
	import CommentThread from '$lib/components/CommentThread.svelte';
	import Field from '$lib/components/Field.svelte';
	import MemberSelect from '$lib/components/MemberSelect.svelte';
	import WhenInput from '$lib/components/WhenInput.svelte';
	import { formatDate } from '$lib/dates';
	import { decidedHowLabel, decisionTargetOptions, encodeDecisionTarget, isActiveDecision, scopeLabel, statusLabel, voteLabel, type DecisionVoteChoice } from '$lib/decisions';
	import { qualifiedMeetingTitle } from '$lib/meetings';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const d = $derived(data.decision);
	const stats = $derived(data.stats);
	const targetOptions = $derived(decisionTargetOptions(data.teams, data.isExec));

	let editing = $state(false);
	let showOverturn = $state(false);
	let editTarget = $state('club');
	let voteChoice = $state<DecisionVoteChoice>('agree');
	let voteReason = $state('');

	$effect(() => {
		editTarget = encodeDecisionTarget(d.scope, d.team_id);
		voteChoice = data.myVote?.vote ?? 'agree';
		voteReason = data.myVote?.reason ?? '';
	});

	const hasExtraRule = $derived(!!d.rule?.trim() && d.rule.trim() !== d.title.trim());
	const hasActions = $derived(
		(d.status === 'proposed' && (data.canManage || data.isPresident)) ||
		(isActiveDecision(d.status) && (data.canOverturnPropose || data.isPresident))
	);
</script>

<div class="dd-crumb"><a class="hint" href="/handbook?tab=decisions">← Decisions</a></div>

{#if form?.error}<p class="callout bad" role="alert">{form.error}</p>{/if}

{#if editing && (data.canManage || data.isPresident)}
	<form method="post" action="?/edit" class="card stack dd-edit" data-sveltekit-reload>
		<Field label="Decision"><input type="text" name="title" maxlength="600" required value={d.title} /></Field>
		<div class="dd-grid">
			<Field label="Team / scope">
				<select name="target" bind:value={editTarget}>
					{#each targetOptions as opt (opt.value)}
						<option value={opt.value}>{opt.label}</option>
					{/each}
				</select>
			</Field>
			<Field label="Owner"><MemberSelect name="owner_id" members={data.people} selected={d.owner_id} /></Field>
		</div>
		<Field label="Details"><textarea name="rule" rows="3" maxlength="4000" value={hasExtraRule ? d.rule : ''}></textarea></Field>
		<details class="disclose">
			<summary>More options</summary>
			<div class="stack">
				<Field label="Context"><textarea name="rationale" rows="2" maxlength="4000" value={d.rationale}></textarea></Field>
				<div class="dd-grid">
					<Field label="Review date"><WhenInput kind="date" name="review_on" value={d.review_on} label="Review date" /></Field>
					<Field label="Knowledge base slug"><input type="text" name="kb_slug" maxlength="160" value={d.kb_slug} /></Field>
				</div>
			</div>
		</details>
		<div class="dd-row">
			<button type="submit" class="btn primary">Save</button>
			<button type="button" class="btn ghost" onclick={() => (editing = false)}>Cancel</button>
		</div>
	</form>
{:else}
	<header class="detail-head">
		<div class="detail-head-main">
			<div class="dd-title-row">
				<h1 class="dd-title">{d.title}</h1>
				<span class="pill" class:done={d.status === 'active'} class:overdue={d.status === 'rejected'}>{statusLabel(d.status)}</span>
			</div>
			{#if data.canManage || data.isPresident || hasActions}
				<div class="dd-row">
					{#if d.status === 'proposed' && (data.canManage || data.isPresident)}
						{#if stats.hasMajority || data.isPresident}
							<form method="post" action="?/confirm" data-sveltekit-reload><button class="btn primary small">Decide Yes</button></form>
						{/if}
						<form method="post" action="?/reject" data-sveltekit-reload><button class="btn danger small">Decide No</button></form>
					{/if}
					{#if isActiveDecision(d.status) && data.canOverturnPropose}
						<button type="button" class="btn small" onclick={() => (showOverturn = !showOverturn)}>Replace</button>
					{/if}
					{#if isActiveDecision(d.status) && data.isPresident}
						<form method="post" action="?/retire" data-sveltekit-reload onsubmit={(e) => { if (!confirm('Retire this decision?')) e.preventDefault(); }}>
							<button class="btn ghost small">Retire</button>
						</form>
					{/if}
					{#if data.canManage || data.isPresident}
						<button type="button" class="btn small" onclick={() => (editing = true)}>Edit</button>
					{/if}
				</div>
			{/if}
		</div>
		<dl class="meta-list">
			<dt>Team</dt><dd>{scopeLabel(d)}</dd>
			{#if d.decided_how}<dt>Method</dt><dd>{decidedHowLabel(d.decided_how)}</dd>{/if}
			{#if d.owner_name}<dt>Owner</dt><dd><a href="/people/{d.owner_id}">{d.owner_name}</a></dd>{/if}
			{#if d.decided_on}<dt>Date</dt><dd>{formatDate(d.decided_on, data.today)}</dd>{/if}
			{#if d.source_meeting_id && d.source_meeting_title}<dt>Meeting</dt><dd><a href="/meetings/{d.source_meeting_id}">{qualifiedMeetingTitle(d.source_meeting_title, d.source_meeting_all_leads ? 'All Leads' : d.source_meeting_kind === 'event' ? 'Club event' : (d.source_meeting_team_name ?? ''), !!d.source_meeting_all_leads)}</a></dd>{/if}
			{#if d.kb_slug}<dt>Document</dt><dd><a href="/handbook/{d.kb_slug}">Open →</a></dd>{/if}
		</dl>
	</header>

	{#if hasExtraRule || d.rationale}
		<section class="card stack dd-body">
			{#if hasExtraRule}<p class="dd-text">{d.rule}</p>{/if}
			{#if d.rationale}<p class="hint" style="margin:0;white-space:pre-wrap">{d.rationale}</p>{/if}
		</section>
	{/if}
{/if}

{#if d.superseded_by}
	<p class="callout">Replaced by <a href="/decisions/{d.superseded_by}">{d.superseded_by_title || `Decision #${d.superseded_by}`}</a>.</p>
{:else if d.replaces_id}
	<p class="callout">Replaces <a href="/decisions/{d.replaces_id}">{d.replaces_title || `Decision #${d.replaces_id}`}</a>.</p>
{/if}

{#if showOverturn && data.canOverturnPropose}
	<form method="post" action="?/overturn" class="card stack dd-edit" data-sveltekit-reload>
		<Field label="Replacement decision"><input type="text" name="title" maxlength="600" required /></Field>
		<Field label="Your reason"><input type="text" name="vote_reason" maxlength="500" required /></Field>
		{#if data.isPresident}<label class="check"><input type="checkbox" name="president_immediate" value="1" /> Enforce immediately</label>{/if}
		<div class="dd-row">
			<button type="submit" class="btn primary small">Propose replacement</button>
			<button type="button" class="btn ghost small" onclick={() => (showOverturn = false)}>Cancel</button>
		</div>
	</form>
{/if}

{#if data.pendingOverturns.length > 0}
	<div class="callout">
		Replacement proposed:
		{#each data.pendingOverturns as po, i}{#if i > 0}{', '}{/if}<a href="/decisions/{po.id}">{po.title}</a>{/each}
	</div>
{/if}

<section class="card stack dd-votes">
	<div class="dd-votes-head">
		<h2 class="section-title" style="margin:0">Votes</h2>
		{#if stats.total > 0}
			<span class="hint">{stats.agree} Yes · {stats.tweak} Refine · {stats.disagree} No</span>
		{:else if d.status === 'proposed'}
			<span class="hint">Needs &gt;50% Yes</span>
		{/if}
	</div>

	{#if data.canVote}
		<form method="post" action="?/vote" class="dd-vote-form" data-sveltekit-reload>
			<div class="dd-choices">
				{#each (['agree', 'tweak', 'disagree'] as const) as ch}
					<button type="button" class="dd-ch" class:on={voteChoice === ch} data-v={ch} onclick={() => (voteChoice = ch)}>{voteLabel(ch)}</button>
				{/each}
			</div>
			<input type="hidden" name="vote" value={voteChoice} />
			<div class="dd-vote-row">
				<input type="text" name="reason" maxlength="600" required bind:value={voteReason} placeholder="Why?" />
				<button type="submit" class="btn primary small">{data.myVote ? 'Update' : 'Vote'}</button>
			</div>
		</form>
	{/if}

	{#if data.votes.length > 0}
		<ul class="dd-vlist">
			{#each data.votes as v (v.id)}
				<li class="dd-vrow" data-v={v.vote}>
					<span class="dd-vbadge" data-v={v.vote}>{voteLabel(v.vote)}</span>
					<div style="min-width:0"><strong>{v.member_name}</strong>{#if v.reason}<span class="muted"> — {v.reason}</span>{/if}</div>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<CommentThread comments={data.comments} viewer={data.viewer} timeZone={data.timeZone} />
<Backlinks items={data.backlinks} />

<style>
	.dd-crumb { margin-bottom: 10px; }
	.dd-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
	.dd-title { margin: 0; font-size: clamp(1.35rem, 2.2vw, 1.85rem); line-height: 1.25; }
	.dd-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
	.dd-body, .dd-edit, .dd-votes { max-width: 52rem; margin-bottom: 18px; }
	.dd-text { margin: 0; white-space: pre-wrap; line-height: 1.55; }
	.dd-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
	.dd-votes-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
	.dd-vote-form { display: grid; gap: 8px; }
	.dd-choices { display: flex; gap: 6px; }
	.dd-ch { flex: 1; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--line-strong); background: var(--bg); color: var(--muted); font: 600 0.85rem/1.2 var(--sans); cursor: pointer; }
	.dd-ch.on[data-v='agree'] { border-color: var(--good); color: var(--good); background: var(--good-surface); }
	.dd-ch.on[data-v='tweak'] { border-color: var(--warn); color: var(--warn); background: var(--warn-surface); }
	.dd-ch.on[data-v='disagree'] { border-color: var(--danger); color: var(--danger); background: var(--danger-surface); }
	.dd-vote-row { display: flex; gap: 8px; }
	.dd-vote-row input { flex: 1; min-width: 0; }
	.dd-vlist { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; }
	.dd-vrow { display: flex; align-items: baseline; gap: 10px; padding: 8px 10px; border-radius: 8px; background: var(--bg); font-size: 0.9rem; }
	.dd-vbadge { flex: none; font-size: 0.74rem; font-weight: 700; min-width: 54px; }
	.dd-vbadge[data-v='agree'] { color: var(--good); }
	.dd-vbadge[data-v='tweak'] { color: var(--warn); }
	.dd-vbadge[data-v='disagree'] { color: var(--danger); }
</style>
