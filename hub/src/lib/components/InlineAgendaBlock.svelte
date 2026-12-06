<script lang="ts">
	import type { LiveDecisionBlock, LiveRoundState, MeetingLiveSnapshot } from '$lib/agenda-timeboxes';
	import { decidedHowLabel } from '$lib/decisions';

	export type LiveBlockStore = {
		snap: MeetingLiveSnapshot;
		inPresent: boolean;
		rosterCount: number;
	};

	let {
		kind,
		blockId,
		store,
		onPost,
		onRemove
	}: {
		kind: 'ask' | 'decision';
		blockId: number;
		store: LiveBlockStore;
		onPost: (payload: Record<string, unknown>) => Promise<boolean>;
		onRemove?: () => void;
	} = $props();

	const round = $derived<LiveRoundState | null>(
		kind === 'ask' ? store.snap.roundsById?.[blockId] ?? null : null
	);
	const dec = $derived<LiveDecisionBlock | null>(
		kind === 'decision' ? store.snap.decisionsById?.[blockId] ?? null : null
	);
	const canManage = $derived(store.snap.canManage);
	const inPresent = $derived(store.inPresent);

	let busy = $state(false);
	let err = $state('');

	// Ask answer state
	let askText = $state('');
	let askSaved = $state(false);
	let askHydrated = $state(false);
	$effect(() => {
		if (round && !askHydrated) {
			askHydrated = true;
			askText = round.myEntry?.body ?? '';
			askSaved = !!round.myEntry;
		}
	});

	// Decision vote state (reasoning required!)
	let votePick = $state<'agree' | 'tweak' | 'disagree'>('agree');
	let voteReason = $state('');
	let voteSaved = $state(false);
	let voteHydrated = $state(false);
	$effect(() => {
		if (dec && !voteHydrated) {
			voteHydrated = true;
			if (dec.myVote) {
				votePick = dec.myVote.vote;
				voteReason = dec.myVote.reason;
				voteSaved = true;
			}
		}
	});

	async function runAction(payload: Record<string, unknown>): Promise<boolean> {
		busy = true;
		err = '';
		try {
			return await onPost(payload);
		} catch (e) {
			err = e instanceof Error ? e.message : 'Action failed.';
			return false;
		} finally {
			busy = false;
		}
	}

	async function submitAsk(e: Event) {
		e.preventDefault();
		if (!round || !askText.trim()) return;
		const ok = await runAction({
			action: 'entry_submit',
			roundId: round.id,
			vote: '',
			body: askText.trim()
		});
		if (ok) askSaved = true;
	}

	async function submitVote(e: Event) {
		e.preventDefault();
		if (!dec) return;
		if (!voteReason.trim()) {
			err = 'Add a short reason for your vote.';
			return;
		}
		const ok = await runAction({
			action: 'decision_vote',
			decisionId: dec.id,
			vote: votePick,
			reason: voteReason.trim()
		});
		if (ok) voteSaved = true;
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="ab-card"
	class:ab-ask={kind === 'ask'}
	class:ab-dec={kind === 'decision'}
	class:ab-dec-active={dec?.status === 'active'}
	class:ab-present={inPresent}
	contenteditable="false"
	onmousedown={(e) => e.stopPropagation()}
>
	{#if kind === 'ask'}
		{#if !round}
			<div class="ab-missing">
				<span>Question #{blockId}</span>
				{#if canManage && onRemove}
					<button type="button" class="ab-x" onclick={onRemove} title="Remove block">×</button>
				{/if}
			</div>
		{:else}
			<div class="ab-head">
				<span class="ab-badge ab-badge-ask">Ask</span>
				<span class="ab-status" class:is-live={round.revealed}>
					{round.revealed ? 'Revealed' : 'Hidden'} · {round.submittedCount}{store.rosterCount > 0 ? `/${store.rosterCount}` : ''}
				</span>
				<div class="ab-actions">
					{#if canManage}
						{#if !round.revealed}
							<button
								type="button"
								class="ab-btn ab-btn-primary"
								disabled={busy}
								onclick={() => runAction({ action: 'round_reveal', roundId: round.id })}
							>Reveal all</button>
						{:else if !round.closed}
							<button
								type="button"
								class="ab-btn"
								disabled={busy}
								onclick={() => runAction({ action: 'round_close', roundId: round.id })}
							>Lock</button>
						{:else}
							<button
								type="button"
								class="ab-btn"
								disabled={busy}
								onclick={() => runAction({ action: 'round_reopen', roundId: round.id })}
							>Reopen</button>
						{/if}
						{#if onRemove && !inPresent}
							<button type="button" class="ab-x" onclick={onRemove} title="Remove from agenda">×</button>
						{/if}
					{/if}
				</div>
			</div>

			<p class="ab-title">{round.prompt}</p>

			{#if err}<p class="ab-err">{err}</p>{/if}

			{#if !round.closed && !inPresent}
				<form class="ab-row-form" onsubmit={submitAsk}>
					<input
						type="text"
						maxlength="600"
						placeholder="Write 1 short answer (hidden until revealed)…"
						bind:value={askText}
						oninput={() => (askSaved = false)}
					/>
					<button type="submit" class="ab-btn ab-btn-primary" disabled={busy || !askText.trim()}>
						{askSaved ? 'Saved ✓' : 'Submit'}
					</button>
				</form>
			{:else if !round.revealed && inPresent}
				<p class="ab-hint">Open this meeting on your phone or laptop to answer — hidden until Reveal.</p>
			{/if}

			{#if round.revealed}
				{#if round.entries.length > 0}
					<ul class="ab-list">
						{#each round.entries as entry (entry.id)}
							<li class="ab-entry">
								<button
									type="button"
									class="ab-up"
									class:upvoted={entry.iUpvoted}
									disabled={busy || round.closed}
									onclick={() => runAction({ action: 'entry_upvote', entryId: entry.id })}
									title="Upvote"
								>▲ {entry.upvotes}</button>
								<span class="ab-entry-text"><strong>{entry.name}:</strong> {entry.body}</span>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="ab-hint">No answers yet.</p>
				{/if}
			{/if}
		{/if}
	{:else}
		{#if !dec}
			<div class="ab-missing">
				<span>Decision #{blockId}</span>
				{#if canManage && onRemove}
					<button type="button" class="ab-x" onclick={onRemove} title="Remove block">×</button>
				{/if}
			</div>
		{:else}
			<div class="ab-head">
				<span class="ab-badge" class:ab-badge-active={dec.status === 'active'} class:ab-badge-prop={dec.status === 'proposed'}>
					{dec.status === 'active' ? '✓ Confirmed Decision' : dec.status === 'proposed' ? 'Proposed · Not confirmed' : dec.status}
				</span>
				<span class="ab-scope">{dec.scopeLabel}</span>
				{#if dec.stats.total > 0}
					<span class="ab-tally">👍 {dec.stats.agree} · ✋ {dec.stats.tweak} · 👎 {dec.stats.disagree}</span>
				{/if}
				<div class="ab-actions">
					<a class="ab-link" href="/decisions/{dec.id}" target="_blank" rel="noopener noreferrer">#{dec.id} ↗</a>
					{#if canManage && onRemove && !inPresent}
						<button type="button" class="ab-x" onclick={onRemove} title="Remove from agenda">×</button>
					{/if}
				</div>
			</div>

			<p class="ab-title">{dec.title}</p>
			{#if dec.rule && dec.rule !== dec.title}
				<p class="ab-rule">{dec.rule}</p>
			{/if}

			{#if err}<p class="ab-err">{err}</p>{/if}

			{#if dec.canVote && !inPresent}
				<form class="ab-vote-form" onsubmit={submitVote}>
					<div class="ab-vote-picks" role="group" aria-label="Your vote">
						<button type="button" class="ab-pick" class:sel-up={votePick === 'agree'} onclick={() => { votePick = 'agree'; voteSaved = false; }}>👍 Agree</button>
						<button type="button" class="ab-pick" class:sel-mid={votePick === 'tweak'} onclick={() => { votePick = 'tweak'; voteSaved = false; }}>✋ Tweak</button>
						<button type="button" class="ab-pick" class:sel-down={votePick === 'disagree'} onclick={() => { votePick = 'disagree'; voteSaved = false; }}>👎 Disagree</button>
					</div>
					<div class="ab-row-form">
						<input
							type="text"
							maxlength="500"
							required
							placeholder="Required: explain your reasoning…"
							bind:value={voteReason}
							oninput={() => (voteSaved = false)}
						/>
						<button type="submit" class="ab-btn ab-btn-primary" disabled={busy || !voteReason.trim()}>
							{voteSaved ? 'Saved ✓' : 'Vote'}
						</button>
					</div>
				</form>
			{:else if dec.status === 'proposed' && inPresent}
				<p class="ab-hint">Open this meeting on your phone or laptop to vote with your reasoning.</p>
			{/if}

			{#if dec.votes.length > 0}
				<ul class="ab-list">
					{#each dec.votes as v (v.id)}
						<li class="ab-entry" class:ab-entry-down={v.vote === 'disagree'} class:ab-entry-mid={v.vote === 'tweak'}>
							<span class="ab-icon">{v.vote === 'disagree' ? '👎' : v.vote === 'tweak' ? '✋' : '👍'}</span>
							<span class="ab-entry-text"><strong>{v.name}:</strong> {v.reason || '—'}</span>
						</li>
					{/each}
				</ul>
			{/if}

			{#if dec.status === 'proposed'}
				<div class="ab-foot">
					<span class="ab-hint">
						{#if dec.stats.hasMajority}
							Majority reached ({dec.stats.agree}/{dec.stats.total})
						{:else}
							Needs &gt;50% 👍 Agree to confirm ({dec.stats.agree}/{dec.stats.total})
						{/if}
					</span>
					<div class="ab-actions">
						{#if dec.stats.hasMajority && (dec.canManage || dec.isPresident)}
							<button
								type="button"
								class="ab-btn ab-btn-good"
								disabled={busy}
								onclick={() => runAction({ action: 'decision_confirm', decisionId: dec.id })}
							>Confirm by majority</button>
						{:else if dec.isPresident}
							<button
								type="button"
								class="ab-btn ab-btn-primary"
								disabled={busy}
								onclick={() => runAction({ action: 'decision_confirm', decisionId: dec.id })}
							>Confirm (President)</button>
						{/if}
					</div>
				</div>
			{:else if dec.decidedHow}
				<p class="ab-hint" style="margin: 0;">{decidedHowLabel(dec.decidedHow)}{dec.ownerName ? ` · Owner: ${dec.ownerName}` : ''}</p>
			{/if}
		{/if}
	{/if}
</div>

<style>
	.ab-card {
		margin: 10px 0;
		padding: 12px 14px;
		border-radius: 10px;
		border: 1px solid var(--line-strong);
		border-left: 3px solid var(--blue, #60a5fa);
		background: color-mix(in srgb, var(--surface-2) 82%, var(--bg));
		display: flex;
		flex-direction: column;
		gap: 8px;
		font-size: 0.9rem;
		line-height: 1.45;
		user-select: text;
	}
	.ab-card.ab-present {
		font-size: 0.98rem;
		padding: 14px 18px;
	}
	.ab-card.ab-dec {
		border-left-color: #f59e0b;
	}
	.ab-card.ab-dec-active {
		border-left-color: var(--good, #34d399);
	}
	.ab-missing {
		display: flex;
		align-items: center;
		justify-content: space-between;
		color: var(--muted);
		font-size: 0.84rem;
	}
	.ab-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 8px;
	}
	.ab-badge {
		display: inline-flex;
		align-items: center;
		height: 21px;
		padding: 0 8px;
		border-radius: 999px;
		font-size: 0.72rem;
		font-weight: 700;
		background: var(--surface);
		border: 1px solid var(--line);
		color: var(--muted);
	}
	.ab-badge-ask {
		background: color-mix(in srgb, var(--blue, #60a5fa) 16%, var(--surface));
		border-color: color-mix(in srgb, var(--blue, #60a5fa) 40%, var(--line));
		color: var(--blue, #60a5fa);
	}
	.ab-badge-prop {
		background: color-mix(in srgb, #f59e0b 16%, var(--surface));
		border-color: color-mix(in srgb, #f59e0b 45%, var(--line));
		color: #fbbf24;
	}
	.ab-badge-active {
		background: color-mix(in srgb, var(--good, #34d399) 16%, var(--surface));
		border-color: color-mix(in srgb, var(--good, #34d399) 42%, var(--line));
		color: var(--good, #34d399);
	}
	.ab-scope,
	.ab-status,
	.ab-tally {
		font-size: 0.76rem;
		color: var(--muted);
	}
	.ab-status.is-live {
		color: var(--good, #34d399);
		font-weight: 600;
	}
	.ab-tally {
		font-family: var(--mono);
		font-weight: 600;
	}
	.ab-actions {
		margin-left: auto;
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.ab-link {
		font-size: 0.76rem;
		color: var(--muted);
		text-decoration: none;
	}
	.ab-link:hover {
		color: var(--fg);
		text-decoration: underline;
	}
	.ab-title {
		margin: 0 !important;
		font-weight: 650;
		color: var(--fg);
		font-size: 1em;
		text-wrap: balance;
	}
	.ab-rule {
		margin: 0 !important;
		font-size: 0.9em;
		color: var(--muted);
		white-space: pre-wrap;
	}
	.ab-hint {
		margin: 0 !important;
		font-size: 0.8rem;
		color: var(--muted);
	}
	.ab-err {
		margin: 0 !important;
		font-size: 0.8rem;
		color: #f87171;
	}
	.ab-row-form {
		display: flex;
		gap: 6px;
		align-items: center;
	}
	.ab-row-form input {
		flex: 1 1 auto;
		min-width: 0;
		height: 32px;
		padding: 0 10px;
		border-radius: 7px;
		border: 1px solid var(--line-strong);
		background: var(--bg);
		color: var(--fg);
		font: 400 0.86rem/1.2 var(--sans);
	}
	.ab-vote-form {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.ab-vote-picks {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.ab-pick {
		padding: 5px 10px;
		border-radius: 7px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--fg);
		font: 600 0.8rem/1.2 var(--sans);
		cursor: pointer;
	}
	.ab-pick:hover {
		border-color: var(--line-strong);
		background: var(--raised);
	}
	.ab-pick.sel-up {
		border-color: var(--good, #34d399);
		background: color-mix(in srgb, var(--good, #34d399) 18%, var(--surface));
		color: var(--good, #34d399);
	}
	.ab-pick.sel-mid {
		border-color: #f59e0b;
		background: color-mix(in srgb, #f59e0b 18%, var(--surface));
		color: #fbbf24;
	}
	.ab-pick.sel-down {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 20%, var(--surface));
		color: #f87171;
	}
	.ab-btn {
		height: 30px;
		padding: 0 10px;
		border-radius: 7px;
		border: 1px solid var(--line-strong);
		background: var(--surface);
		color: var(--fg);
		font: 600 0.78rem/1 var(--sans);
		cursor: pointer;
		white-space: nowrap;
	}
	.ab-btn:hover:not(:disabled) {
		background: var(--raised);
	}
	.ab-btn:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.ab-btn-primary {
		background: var(--accent);
		border-color: var(--accent);
		color: #fff;
	}
	.ab-btn-good {
		background: color-mix(in srgb, var(--good, #34d399) 22%, var(--surface));
		border-color: var(--good, #34d399);
		color: var(--good, #34d399);
	}
	.ab-x {
		width: 24px;
		height: 24px;
		border-radius: 6px;
		border: 0;
		background: transparent;
		color: var(--muted);
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
	}
	.ab-x:hover {
		background: var(--raised);
		color: var(--fg);
	}
	.ab-list {
		list-style: none !important;
		padding: 0 !important;
		margin: 0 !important;
		display: flex;
		flex-direction: column;
		gap: 5px;
	}
	.ab-entry {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 6px 9px;
		border-radius: 7px;
		background: var(--surface);
		border: 1px solid var(--line);
		margin: 0 !important;
	}
	.ab-entry-down {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
	}
	.ab-entry-mid {
		border-color: color-mix(in srgb, #f59e0b 40%, var(--line));
	}
	.ab-icon {
		flex: none;
	}
	.ab-up {
		flex: none;
		padding: 2px 7px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: var(--surface-2);
		color: var(--muted);
		font: 700 0.74rem/1.3 var(--mono);
		cursor: pointer;
	}
	.ab-up:hover:not(:disabled),
	.ab-up.upvoted {
		border-color: var(--blue, #60a5fa);
		background: color-mix(in srgb, var(--blue, #60a5fa) 18%, var(--surface));
		color: var(--blue, #60a5fa);
	}
	.ab-entry-text {
		min-width: 0;
		color: var(--fg);
	}
	.ab-foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding-top: 4px;
		border-top: 1px solid color-mix(in srgb, var(--line) 60%, transparent);
	}
</style>
