<script lang="ts">
	import Backlinks from '$lib/components/Backlinks.svelte';
	import Field from '$lib/components/Field.svelte';
	import MemberSelect from '$lib/components/MemberSelect.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { formatDate } from '$lib/dates';
	import { decidedHowLabel, isReviewDue, scopeLabel, statusLabel, type DecisionScope, type DecisionVoteChoice } from '$lib/decisions';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const d = $derived(data.decision);
	const stats = $derived(data.stats);
	const reviewDue = $derived(isReviewDue(d, data.today));

	let editing = $state(false);
	let overturning = $state(false);
	let retiring = $state(false);

	let editScope = $state<DecisionScope>('club');
	let editTeamId = $state('');
	let voteChoice = $state<DecisionVoteChoice>('agree');
	let voteReason = $state('');

	$effect(() => {
		editScope = d.scope;
		editTeamId = d.team_id ? String(d.team_id) : '';
		voteChoice = data.myVote?.vote ?? 'agree';
		voteReason = data.myVote?.reason ?? '';
	});

	const disagrees = $derived(data.votes.filter((v) => v.vote === 'disagree'));
	const tweaks = $derived(data.votes.filter((v) => v.vote === 'tweak'));
	const agrees = $derived(data.votes.filter((v) => v.vote === 'agree'));
</script>

<PageHead
	eyebrow={`Decision #${d.id} · ${scopeLabel(d)}`}
	title={d.title}
>
	{#snippet sub()}
		<span class="dec-head-meta">
			<span class="dec-status-badge st-{d.status}">{statusLabel(d.status)}</span>
			{#if d.decided_how}<span>{decidedHowLabel(d.decided_how)}</span>{/if}
			{#if d.owner_name}<span>· Enforcing owner: <a href="/people/{d.owner_id}">{d.owner_name}</a></span>{/if}
			{#if d.decided_on}<span>· {d.status === 'active' ? 'Effective' : 'Date'} {formatDate(d.decided_on, data.today)}</span>{/if}
			{#if d.review_on}
				<span class:warn-text={reviewDue}>· Review {formatDate(d.review_on, data.today)}{reviewDue ? ' (due)' : ''}</span>
			{/if}
		</span>
	{/snippet}
	{#snippet actions()}
		<a class="btn ghost" href="/decisions">All decisions</a>
		{#if data.canManage || data.isPresident}
			<button type="button" class="btn" onclick={() => { editing = !editing; overturning = false; retiring = false; }}>
				{editing ? 'Cancel edit' : 'Edit'}
			</button>
		{/if}
	{/snippet}
</PageHead>

{#if form?.error}
	<p class="callout bad" role="alert">{form.error}</p>
{/if}

{#if d.superseded_by}
	<p class="callout">
		This decision was <strong>superseded</strong> by <a href="/decisions/{d.superseded_by}">Decision #{d.superseded_by}: {d.superseded_by_title || 'Newer decision'}</a>.
	</p>
{/if}

{#if d.replaces_id}
	<p class="callout">
		{#if d.status === 'proposed'}
			<strong>Overturn proposal:</strong> If confirmed, this replaces <a href="/decisions/{d.replaces_id}">Decision #{d.replaces_id}: {d.replaces_title || 'Older decision'}</a>.
		{:else}
			Replaces <a href="/decisions/{d.replaces_id}">Decision #{d.replaces_id}: {d.replaces_title || 'Older decision'}</a>.
		{/if}
	</p>
{/if}

{#if data.pendingOverturns.length > 0}
	<div class="callout">
		<strong>Open overturn proposal{data.pendingOverturns.length > 1 ? 's' : ''}:</strong>
		{#each data.pendingOverturns as po, i (po.id)}
			{#if i > 0}{', '}{/if}
			<a href="/decisions/{po.id}">#{po.id} {po.title}</a>
		{/each}
	</div>
{/if}

<div class="grid-2 wide-left">
	<div class="stack">
		<!-- Binding Rule & Rationale -->
		<section class="card stack dec-body-card" class:is-active={d.status === 'active'}>
			<div>
				<p class="eyebrow" style="margin: 0 0 6px;">Binding rule</p>
				<p class="dec-rule-text">{d.rule || d.title}</p>
			</div>

			{#if d.rationale}
				<div>
					<p class="eyebrow" style="margin: 0 0 6px;">Why / rationale</p>
					<p class="dec-rationale">{d.rationale}</p>
				</div>
			{/if}

			<div class="dec-links-row">
				{#if d.source_meeting_id}
					<a class="link-pill" href="/meetings/{d.source_meeting_id}">
						Source meeting: {d.source_meeting_title || `#${d.source_meeting_id}`}{#if d.source_meeting_date} ({formatDate(d.source_meeting_date, data.today)}){/if}
					</a>
				{/if}
				{#if d.team_id}
					<a class="link-pill" href="/teams/{d.team_id}">Team: {d.team_name}</a>
				{/if}
				{#if d.kb_slug}
					<a class="link-pill" href="/handbook/{d.kb_slug}">Knowledge base: {d.kb_slug}</a>
				{/if}
			</div>

			{#if data.replacedDecisions.length > 0}
				<div class="dec-history-note">
					<span class="hint">Supersedes:</span>
					{#each data.replacedDecisions as rd, i (rd.id)}
						{#if i > 0}{', '}{/if}
						<a href="/decisions/{rd.id}">#{rd.id} {rd.title}</a>
					{/each}
				</div>
			{/if}
		</section>

		<!-- Edit Drawer -->
		{#if editing && (data.canManage || data.isPresident)}
			<form method="post" action="?/edit" class="card stack" data-sveltekit-reload>
				<strong>Edit decision details</strong>
				<Field label="Title">
					<input type="text" name="title" value={d.title} maxlength="200" required />
				</Field>
				<Field label="Binding rule">
					<textarea name="rule" rows="4" maxlength="4000">{d.rule}</textarea>
				</Field>
				<Field label="Why / rationale">
					<textarea name="rationale" rows="3" maxlength="4000">{d.rationale}</textarea>
				</Field>
				<div class="dec-edit-grid">
					<Field label="Scope">
						<select name="scope" bind:value={editScope}>
							<option value="club">Club-wide</option>
							<option value="all_leads">All Leads</option>
							{#if data.isExec}<option value="exec">Exec Board</option>{/if}
							<option value="team">Specific team</option>
						</select>
					</Field>
					{#if editScope === 'team'}
						<Field label="Team">
							<select name="team_id" bind:value={editTeamId} required>
								<option value="">Choose team…</option>
								{#each data.teams as t (t.id)}
									<option value={String(t.id)}>{t.name}</option>
								{/each}
							</select>
						</Field>
					{/if}
					<Field label="Enforcing owner">
						<MemberSelect name="owner_id" members={data.people} value={d.owner_id ?? undefined} />
					</Field>
					<Field label="Review date">
						<input type="date" name="review_on" value={d.review_on} />
					</Field>
				</div>
				<Field label="Knowledge base slug (optional, if graduated to long-term KB)">
					<input type="text" name="kb_slug" value={d.kb_slug} placeholder="e.g. technical-onboarding-hive-architecture" maxlength="160" />
				</Field>
				<div class="dec-btn-row">
					<button type="submit" class="btn primary">Save changes</button>
					<button type="button" class="btn ghost" onclick={() => (editing = false)}>Cancel</button>
				</div>
			</form>
		{/if}

		<!-- Propose to Overturn / Replace Active Decision -->
		{#if overturning && data.canOverturnPropose}
			<form method="post" action="?/overturn" class="card stack" data-sveltekit-reload>
				<div>
					<strong>Propose to overturn &amp; replace Decision #{d.id}</strong>
					<p class="hint" style="margin: 4px 0 0;">
						{#if data.isPresident}
							Creates a replacement proposal for majority vote, or check below to overturn immediately as President.
						{:else}
							Creates a new proposal linked to this decision. Once a majority votes Support, confirming it automatically marks Decision #{d.id} as Superseded.
						{/if}
					</p>
				</div>
				<Field label="New decision title">
					<input type="text" name="title" maxlength="200" required placeholder="Replacement rule title…" />
				</Field>
				<Field label="New binding rule">
					<textarea name="rule" rows="3" maxlength="4000" required placeholder="What should the new rule be instead?"></textarea>
				</Field>
				<Field label="Why overturn the old decision?">
					<textarea name="rationale" rows="2" maxlength="4000" placeholder="What changed or broke with the previous decision?"></textarea>
				</Field>
				<Field label="Your reasoning (required — recorded with your opening Support vote)">
					<input type="text" name="vote_reason" maxlength="500" required placeholder="Briefly explain why we should replace the old rule…" />
				</Field>
				{#if data.isPresident}
					<label class="dec-pres-check">
						<input type="checkbox" name="president_immediate" value="1" />
						<span>Overturn &amp; enforce immediately as President</span>
					</label>
				{/if}
				<div class="dec-btn-row">
					<button type="submit" class="btn primary">Create replacement proposal</button>
					<button type="button" class="btn ghost" onclick={() => (overturning = false)}>Cancel</button>
				</div>
			</form>
		{/if}

		<!-- Who Agreed / Tweaked / Disagreed & Why -->
		<section class="card stack">
			<div class="votes-head">
				<div>
					<h2 class="section-title" style="margin: 0;">Votes &amp; reasons</h2>
					<p class="hint" style="margin: 3px 0 0;">
						{#if stats.total === 0}
							No votes recorded yet. Majority (&gt;50% Support) confirms or overturns.
						{:else if stats.hasMajority}
							<strong>Majority reached</strong> ({stats.agree}/{stats.total} support — {Math.round((stats.agree / stats.total) * 100)}%).
						{:else}
							No majority yet ({stats.agree}/{stats.total} support — need more than 50% Support).
						{/if}
					</p>
				</div>
				{#if stats.total > 0}
					<div class="vote-summary-nums">
						<span class="vs-up">Support {stats.agree}</span>
						<span class="vs-mid">Refine {stats.tweak}</span>
						<span class="vs-down">Oppose {stats.disagree}</span>
					</div>
				{/if}
			</div>

			{#if stats.total > 0}
				<div class="vote-meter" aria-hidden="true">
					{#if stats.agree > 0}<span class="m-up" style="width: {(stats.agree / stats.total) * 100}%;"></span>{/if}
					{#if stats.tweak > 0}<span class="m-mid" style="width: {(stats.tweak / stats.total) * 100}%;"></span>{/if}
					{#if stats.disagree > 0}<span class="m-down" style="width: {(stats.disagree / stats.total) * 100}%;"></span>{/if}
				</div>
			{/if}

			{#if data.canVote}
				<form method="post" action="?/vote" class="vote-box stack" data-sveltekit-reload>
					<div class="vote-choices" role="radiogroup" aria-label="Your vote">
						<label class="vc-opt vc-up" class:selected={voteChoice === 'agree'}>
							<input type="radio" name="vote" value="agree" bind:group={voteChoice} />
							<span>Support</span>
						</label>
						<label class="vc-opt vc-mid" class:selected={voteChoice === 'tweak'}>
							<input type="radio" name="vote" value="tweak" bind:group={voteChoice} />
							<span>Refine</span>
						</label>
						<label class="vc-opt vc-down" class:selected={voteChoice === 'disagree'}>
							<input type="radio" name="vote" value="disagree" bind:group={voteChoice} />
							<span>Oppose</span>
						</label>
					</div>
					<div class="vote-reason-row">
						<input
							type="text"
							name="reason"
							maxlength="600"
							required
							placeholder={voteChoice === 'agree'
								? 'Required: why do you support this?'
								: voteChoice === 'tweak'
									? 'Required: what detail, nuance, or condition should be added?'
									: 'Required: what is your objection or alternative?'}
							bind:value={voteReason}
						/>
						<button type="submit" class="btn small primary" disabled={!voteReason.trim()}>
							{data.myVote ? 'Update vote' : 'Record vote'}
						</button>
					</div>
				</form>
			{/if}

			{#if disagrees.length > 0}
				<div class="vote-group">
					<h3 class="vg-title vg-down">Opposed ({disagrees.length})</h3>
					<ul class="vote-rows">
						{#each disagrees as r (r.id)}
							<li class="vote-row vr-down">
								<a class="vr-who" href="/people/{r.member_id}">{r.member_name}</a>
								<span class="vr-reason">{r.reason || 'No reason written'}</span>
							</li>
						{/each}
					</ul>
				</div>
			{/if}

			{#if tweaks.length > 0}
				<div class="vote-group">
					<h3 class="vg-title vg-mid">Suggested refinements ({tweaks.length})</h3>
					<ul class="vote-rows">
						{#each tweaks as r (r.id)}
							<li class="vote-row vr-mid">
								<a class="vr-who" href="/people/{r.member_id}">{r.member_name}</a>
								<span class="vr-reason">{r.reason || 'No note written'}</span>
							</li>
						{/each}
					</ul>
				</div>
			{/if}

			{#if agrees.length > 0}
				<div class="vote-group">
					<h3 class="vg-title vg-up">Supported ({agrees.length})</h3>
					<ul class="vote-rows">
						{#each agrees as r (r.id)}
							<li class="vote-row">
								<a class="vr-who" href="/people/{r.member_id}">{r.member_name}</a>
								{#if r.reason}<span class="vr-reason">{r.reason}</span>{/if}
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		</section>

		<Backlinks items={data.backlinks} />
	</div>

	<!-- Right Authority / Action Rail -->
	<aside class="stack">
		<section class="card stack">
			<h2 class="section-title" style="margin: 0;">Governance</h2>

			{#if d.status === 'proposed'}
				{#if stats.hasMajority && (data.canManage || data.isPresident)}
					<form method="post" action="?/confirm" data-sveltekit-reload>
						<button type="submit" class="btn primary full-w">
							{d.replaces_id ? `Confirm by majority & overturn #${d.replaces_id}` : 'Confirm by majority vote'}
						</button>
					</form>
				{:else if data.isPresident}
					<p class="hint" style="margin: 0;">
						Majority vote hasn’t passed yet ({stats.agree}/{stats.total}). As President, you hold final authority to confirm or veto.
					</p>
					<form method="post" action="?/confirm" data-sveltekit-reload>
						<button type="submit" class="btn primary full-w">
							{d.replaces_id ? `Confirm as President & overturn #${d.replaces_id}` : 'Confirm immediately (President)'}
						</button>
					</form>
				{:else}
					<p class="hint" style="margin: 0;">
						Needs a strict majority (&gt;50% Support) to confirm and take effect.
					</p>
				{/if}

				{#if data.isPresident || data.canManage || d.created_by === data.viewer.id}
					<button type="button" class="btn ghost full-w" onclick={() => (retiring = !retiring)}>
						{data.isPresident ? 'Veto / close proposal' : 'Withdraw proposal'}
					</button>
				{/if}
			{:else if d.status === 'active'}
				<p class="hint" style="margin: 0;">
					This decision is currently <strong>enforced</strong> across {scopeLabel(d)}. Overturning it requires a replacement proposal with a majority vote (or President authority).
				</p>
				{#if data.canOverturnPropose}
					<button type="button" class="btn full-w" onclick={() => { overturning = !overturning; editing = false; retiring = false; }}>
						{overturning ? 'Cancel overturn' : 'Propose to overturn / replace'}
					</button>
				{/if}
				{#if data.isPresident}
					<button type="button" class="btn ghost full-w" onclick={() => { retiring = !retiring; overturning = false; }}>
						Overturn / retire (President)
					</button>
				{/if}
			{:else}
				<p class="hint" style="margin: 0;">
					This decision is no longer active ({statusLabel(d.status)}).
				</p>
			{/if}

			{#if retiring}
				<form method="post" action="?/retire" class="stack" data-sveltekit-reload>
					<input type="text" name="note" maxlength="500" placeholder="Reason for overturning / closing (optional)…" />
					<div class="dec-btn-row">
						<button type="submit" class="btn primary small">Confirm</button>
						<button type="button" class="btn ghost small" onclick={() => (retiring = false)}>Cancel</button>
					</div>
				</form>
			{/if}
		</section>
	</aside>
</div>

<style>
	.dec-head-meta {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 8px;
	}
	.warn-text {
		color: #fbbf24;
		font-weight: 600;
	}
	.dec-status-badge {
		display: inline-flex;
		align-items: center;
		height: 22px;
		padding: 0 9px;
		border-radius: 999px;
		font-size: 0.74rem;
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
	.dec-body-card.is-active {
		border-left: 3px solid var(--good, #34d399);
	}
	.dec-rule-text {
		margin: 0;
		font-size: 1.04rem;
		line-height: 1.6;
		white-space: pre-wrap;
		color: var(--fg);
	}
	.dec-rationale {
		margin: 0;
		font-size: 0.94rem;
		line-height: 1.55;
		white-space: pre-wrap;
		color: var(--muted);
	}
	.dec-links-row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.link-pill {
		display: inline-flex;
		align-items: center;
		padding: 4px 10px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface-2);
		color: var(--fg);
		font-size: 0.8rem;
		text-decoration: none;
	}
	.link-pill:hover {
		border-color: var(--line-strong);
		background: var(--raised);
	}
	.dec-history-note {
		font-size: 0.84rem;
		color: var(--muted);
	}
	.dec-edit-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		gap: 10px;
	}
	.dec-btn-row {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.dec-pres-check {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 0.88rem;
		cursor: pointer;
	}
	.votes-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px 14px;
	}
	.vote-summary-nums {
		display: inline-flex;
		gap: 10px;
		font: 700 0.92rem/1 var(--mono);
	}
	.vs-up { color: var(--good, #34d399); }
	.vs-mid { color: #fbbf24; }
	.vs-down { color: #f87171; }
	.vote-meter {
		display: flex;
		height: 8px;
		border-radius: 999px;
		overflow: hidden;
		background: var(--surface-2);
	}
	.m-up { background: var(--good, #34d399); }
	.m-mid { background: #f59e0b; }
	.m-down { background: var(--accent); }
	.vote-box {
		padding: 12px;
		border-radius: 10px;
		border: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 65%, var(--bg));
		gap: 8px;
	}
	.vote-choices {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.vc-opt {
		flex: 1 1 100px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: 8px 12px;
		border-radius: 9px;
		border: 1px solid var(--line-strong);
		background: var(--surface);
		font: 650 0.88rem/1.2 var(--sans);
		cursor: pointer;
	}
	.vc-opt input {
		position: absolute;
		opacity: 0;
		pointer-events: none;
	}
	.vc-up.selected {
		border-color: var(--good, #34d399);
		background: color-mix(in srgb, var(--good, #34d399) 18%, var(--surface));
		color: var(--good, #34d399);
	}
	.vc-mid.selected {
		border-color: #f59e0b;
		background: color-mix(in srgb, #f59e0b 18%, var(--surface));
		color: #fbbf24;
	}
	.vc-down.selected {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 20%, var(--surface));
		color: #f87171;
	}
	.vote-reason-row {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.vote-reason-row input {
		flex: 1 1 auto;
		min-width: 0;
	}
	.vote-group {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.vg-title {
		margin: 4px 0 0;
		font-size: 0.8rem;
		font-weight: 750;
		letter-spacing: 0.03em;
		text-transform: uppercase;
	}
	.vg-down { color: #f87171; }
	.vg-mid { color: #fbbf24; }
	.vg-up { color: var(--good, #34d399); }
	.vote-rows {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.vote-row {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 10px;
		padding: 8px 11px;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: var(--surface-2);
		font-size: 0.9rem;
	}
	.vr-down {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
	}
	.vr-mid {
		border-color: color-mix(in srgb, #f59e0b 40%, var(--line));
	}
	.vr-who {
		font-weight: 650;
		text-decoration: none;
		color: var(--fg);
	}
	.vr-who:hover {
		text-decoration: underline;
	}
	.vr-reason {
		color: var(--muted);
	}
	.full-w {
		width: 100%;
		justify-content: center;
	}
</style>
