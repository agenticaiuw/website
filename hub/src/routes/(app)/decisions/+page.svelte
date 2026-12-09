<script lang="ts">
	import Empty from '$lib/components/Empty.svelte';
	import Field from '$lib/components/Field.svelte';
	import MemberSelect from '$lib/components/MemberSelect.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { formatDate } from '$lib/dates';
	import { decidedHowLabel, formatVoteSummary, isReviewDue, scopeLabel, statusLabel, type DecisionScope } from '$lib/decisions';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let showCreate = $state(false);
	let draftScope = $state<DecisionScope>('club');
	let draftTeamId = $state<string>('');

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
</script>

<PageHead
	title="Decisions"
	sub="Enforced mid-term rules & commitments. Confirmed or overturned by majority vote (President holds final authority)."
>
	{#snippet actions()}
		{#if data.canCreate}
			<button type="button" class="btn primary" onclick={() => (showCreate = !showCreate)}>
				{showCreate ? 'Close form' : 'Propose decision'}
			</button>
		{/if}
	{/snippet}
</PageHead>

{#if form?.error}
	<p class="callout bad" role="alert">{form.error}</p>
{/if}

{#if showCreate && data.canCreate}
	<form method="post" action="?/create" class="card stack dec-form" data-sveltekit-reload>
		<div class="dec-form-head">
			<strong>New decision proposal</strong>
			<span class="hint">
				{#if data.isPresident}
					Starts as Proposed for majority vote, or check below to enforce immediately as President.
				{:else}
					Starts as Proposed — opens for Support / Refine / Oppose votes with reasons, confirmed by majority vote.
				{/if}
			</span>
		</div>

		<Field label="Decision title">
			<input type="text" name="title" maxlength="200" required placeholder="e.g. Post weekly team goals every Sunday" />
		</Field>

		<Field label="Binding rule (what people must actually follow)">
			<textarea name="rule" rows="3" maxlength="4000" placeholder="Spell out the exact rule, owner responsibility, and when it takes effect…"></textarea>
		</Field>

		<Field label="Why / context (optional)">
			<textarea name="rationale" rows="2" maxlength="4000" placeholder="What problem does this solve? Any tradeoffs?"></textarea>
		</Field>

		<div class="dec-form-grid">
			<Field label="Applies to (scope)">
				<select name="scope" bind:value={draftScope}>
					<option value="club">Club-wide</option>
					<option value="all_leads">All Leads</option>
					{#if data.isExec}<option value="exec">Exec Board</option>{/if}
					<option value="team">Specific team</option>
				</select>
			</Field>

			{#if draftScope === 'team'}
				<Field label="Team">
					<select name="team_id" bind:value={draftTeamId} required>
						<option value="">Choose team…</option>
						{#each data.teams as t (t.id)}
							<option value={String(t.id)}>{t.name}</option>
						{/each}
					</select>
				</Field>
			{/if}

			<Field label="Enforcing owner">
				<MemberSelect name="owner_id" members={data.people} value={data.viewer.id} />
			</Field>

			<Field label="Review date (optional)">
				<input type="date" name="review_on" />
			</Field>
		</div>

		<Field label="Your reasoning (required — recorded with your opening Support vote)">
			<input type="text" name="vote_reason" maxlength="500" required placeholder="Briefly explain why you support this decision…" />
		</Field>

		{#if data.isPresident}
			<label class="dec-pres-check">
				<input type="checkbox" name="president_immediate" value="1" />
				<span>Enforce immediately as President (skip waiting for majority vote)</span>
			</label>
		{/if}

		<div class="dec-form-actions">
			<button type="submit" class="btn primary">Save decision</button>
			<button type="button" class="btn ghost" onclick={() => (showCreate = false)}>Cancel</button>
		</div>
	</form>
{/if}

<div class="dec-toolbar">
	<nav class="seg" aria-label="Decision status">
		<a href={tabHref('active')} aria-current={data.statusTab === 'active' ? 'page' : undefined}>
			Active {#if data.counts.active > 0}<span class="dec-cnt">{data.counts.active}</span>{/if}
		</a>
		<a href={tabHref('proposed')} aria-current={data.statusTab === 'proposed' ? 'page' : undefined}>
			Proposed {#if data.counts.proposed > 0}<span class="dec-cnt">{data.counts.proposed}</span>{/if}
		</a>
		<a href={tabHref('past')} aria-current={data.statusTab === 'past' ? 'page' : undefined}>
			Past {#if data.counts.past > 0}<span class="dec-cnt">{data.counts.past}</span>{/if}
		</a>
	</nav>

	<div class="dec-scope-pills" aria-label="Filter by scope">
		<a class="scope-chip" class:active={data.scopeFilter === 'all' && !data.teamFilter} href={tabHref(data.statusTab, 'all', 0)}>All</a>
		<a class="scope-chip" class:active={data.scopeFilter === 'club'} href={tabHref(data.statusTab, 'club', 0)}>Club-wide</a>
		<a class="scope-chip" class:active={data.scopeFilter === 'all_leads'} href={tabHref(data.statusTab, 'all_leads', 0)}>All Leads</a>
		{#if data.isExec}
			<a class="scope-chip" class:active={data.scopeFilter === 'exec'} href={tabHref(data.statusTab, 'exec', 0)}>Exec</a>
		{/if}
		{#each data.teams.filter((t) => t.kind === 'project') as t (t.id)}
			<a class="scope-chip" class:active={data.teamFilter === t.id} href={tabHref(data.statusTab, 'team', t.id)}>{t.name}</a>
		{/each}
	</div>
</div>

{#if data.decisions.length === 0}
	<Empty>
		{#if data.statusTab === 'active'}
			No active enforced decisions here yet. Propose one above, or promote a passing Quick Vote from a meeting.
		{:else if data.statusTab === 'proposed'}
			No open decision proposals right now.
		{:else}
			No superseded or retired decisions yet.
		{/if}
	</Empty>
{:else}
	<div class="dec-list">
		{#each data.decisions as d (d.id)}
			{@const reviewDue = isReviewDue(d, data.today)}
			{@const agree = d.agree_count ?? 0}
			{@const tweak = d.tweak_count ?? 0}
			{@const disagree = d.disagree_count ?? 0}
			{@const totalVotes = agree + tweak + disagree}
			<a class="card dec-card" class:is-active={d.status === 'active'} class:is-past={d.status === 'superseded' || d.status === 'retired'} href="/decisions/{d.id}">
				<div class="dec-card-top">
					<span class="dec-status-badge st-{d.status}">{statusLabel(d.status)}</span>
					<span class="dec-scope-badge">{scopeLabel(d)}</span>
					{#if d.replaces_id && d.status === 'proposed'}
						<span class="dec-meta-pill warn">Overturns #{d.replaces_id}</span>
					{/if}
					{#if reviewDue}
						<span class="dec-meta-pill warn">Review due</span>
					{/if}
					{#if totalVotes > 0}
						<span class="dec-vote-pill">{agree} Support · {tweak} Refine · {disagree} Oppose</span>
					{:else if d.vote_summary}
						<span class="dec-vote-pill">{formatVoteSummary(d.vote_summary)}</span>
					{/if}
				</div>
				<h2 class="dec-title">{d.title}</h2>
				{#if d.rule && d.rule !== d.title}
					<p class="dec-rule">{d.rule}</p>
				{/if}
				<div class="dec-foot">
					{#if d.owner_name}<span>Owner: <strong>{d.owner_name}</strong></span>{/if}
					{#if d.decided_on}<span>{d.status === 'active' ? 'Enforced since' : 'Date'} {formatDate(d.decided_on, data.today)}</span>{/if}
					{#if d.review_on}<span>Review {formatDate(d.review_on, data.today)}</span>{/if}
					{#if d.decided_how}<span>{decidedHowLabel(d.decided_how)}</span>{/if}
					{#if d.source_meeting_title}<span>From {d.source_meeting_title}</span>{/if}
					{#if d.superseded_by}<span>Replaced by #{d.superseded_by}</span>{/if}
				</div>
			</a>
		{/each}
	</div>
{/if}

<style>
	.dec-form {
		margin-bottom: 18px;
		gap: 12px;
	}
	.dec-form-head {
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.dec-form-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
		gap: 12px;
	}
	.dec-pres-check {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 0.88rem;
		color: var(--fg);
		cursor: pointer;
	}
	.dec-form-actions {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.dec-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px 14px;
		margin-bottom: 16px;
	}
	.dec-cnt {
		margin-left: 5px;
		font-size: 0.75rem;
		opacity: 0.72;
	}
	.dec-scope-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.scope-chip {
		display: inline-flex;
		align-items: center;
		padding: 4px 10px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--muted);
		font-size: 0.78rem;
		font-weight: 500;
		text-decoration: none;
	}
	.scope-chip:hover,
	.scope-chip.active {
		border-color: var(--line-strong);
		background: var(--raised);
		color: var(--fg);
	}
	.dec-list {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.dec-card {
		display: flex;
		flex-direction: column;
		gap: 7px;
		text-decoration: none;
		color: inherit;
		transition: border-color 0.14s ease, background-color 0.14s ease;
	}
	.dec-card:hover {
		border-color: var(--line-strong);
		background: color-mix(in srgb, var(--raised) 50%, var(--surface));
	}
	.dec-card.is-active {
		border-left: 3px solid var(--good, #34d399);
	}
	.dec-card.is-past {
		opacity: 0.76;
	}
	.dec-card-top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.dec-status-badge,
	.dec-scope-badge,
	.dec-meta-pill,
	.dec-vote-pill {
		display: inline-flex;
		align-items: center;
		height: 22px;
		padding: 0 8px;
		border-radius: 999px;
		font-size: 0.73rem;
		font-weight: 700;
	}
	.st-active {
		background: color-mix(in srgb, var(--good, #34d399) 16%, var(--surface));
		color: var(--good, #34d399);
		border: 1px solid color-mix(in srgb, var(--good, #34d399) 40%, var(--line));
	}
	.st-proposed {
		background: color-mix(in srgb, var(--blue, #60a5fa) 16%, var(--surface));
		color: var(--blue, #60a5fa);
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 40%, var(--line));
	}
	.st-superseded,
	.st-retired {
		background: var(--surface-2);
		color: var(--muted);
		border: 1px solid var(--line);
	}
	.dec-scope-badge {
		background: var(--surface-2);
		color: var(--fg);
		border: 1px solid var(--line);
		font-weight: 600;
	}
	.dec-meta-pill.warn {
		background: color-mix(in srgb, #f59e0b 16%, var(--surface));
		color: #fbbf24;
		border: 1px solid color-mix(in srgb, #f59e0b 45%, var(--line));
	}
	.dec-vote-pill {
		margin-left: auto;
		background: var(--surface-2);
		color: var(--muted);
		border: 1px solid var(--line);
		font-family: var(--mono);
		font-weight: 600;
	}
	.dec-title {
		margin: 0;
		font-size: 1.04rem;
		font-weight: 700;
		line-height: 1.35;
		text-wrap: balance;
	}
	.dec-rule {
		margin: 0;
		font-size: 0.9rem;
		line-height: 1.5;
		color: var(--muted);
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.dec-foot {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		font-size: 0.78rem;
		color: var(--muted);
	}
	.dec-foot strong {
		color: var(--fg);
		font-weight: 600;
	}
</style>
