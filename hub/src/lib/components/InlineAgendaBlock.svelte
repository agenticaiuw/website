<script lang="ts">
	import { formatCountdown, type LiveDecisionBlock, type LiveRoundState, type LiveTimerState, type MeetingLiveSnapshot } from '$lib/meetings';
	import { decidedHowLabel, encodeDecisionTarget, statusLabel, voteLabel, type DecisionTargetOption } from '$lib/decisions';

	export type LiveAttendee = { id: number; name: string; status?: string | null };
	export type LiveBlockStore = {
		meetingId: number;
		snap: MeetingLiveSnapshot;
		liveTimer: LiveTimerState | null;
		liveRemainingSec: number;
		inPresent: boolean;
		rosterCount: number;
		attendees: LiveAttendee[];
		decisionOptions?: DecisionTargetOption[];
		defaultDecisionTarget?: string;
		onPost?: (payload: Record<string, unknown>) => Promise<boolean>;
		onCreateAsk?: (prompt: string) => Promise<number | null>;
		onCreateDecision?: (title: string, rule: string, target?: string) => Promise<number | null>;
		onStartTimer?: (minutes: number, label: string) => void;
		onPauseTimer?: () => void;
		onResumeTimer?: () => void;
		onAddMinute?: () => void;
		onClearTimer?: () => void;
	};

	let { kind, blockId, store, onPost, onRemove }: {
		kind: 'ask' | 'decision';
		blockId: number;
		store: LiveBlockStore;
		onPost: (payload: Record<string, unknown>) => Promise<boolean>;
		onRemove?: () => void;
	} = $props();

	const round = $derived<LiveRoundState | null>(kind === 'ask' ? store.snap.roundsById?.[blockId] ?? null : null);
	const dec = $derived<LiveDecisionBlock | null>(kind === 'decision' ? store.snap.decisionsById?.[blockId] ?? null : null);
	const canManage = $derived(store.snap.canManage);
	const inPresent = $derived(store.inPresent);

	let busy = $state(false);
	let err = $state('');
	let askText = $state('');
	let askSaved = $state(false);
	let askHydrated = $state(false);
	let askFocused = $state(false);
	$effect(() => {
		if (!round) return;
		if (!askHydrated) {
			askHydrated = true;
			askText = round.myEntry?.body ?? '';
			askSaved = !!round.myEntry;
		} else if (!askFocused && askSaved && round.myEntry && round.myEntry.body !== askText) {
			askText = round.myEntry.body;
		}
	});

	let timerMenuOpen = $state(false);
	let timerCustomMin = $state(2);
	const blockTimerLabel = $derived((kind === 'ask' ? round?.prompt || `Ask #${blockId}` : dec?.title || `Decision #${blockId}`).slice(0, 72));
	const isThisTimer = $derived(!!store.liveTimer?.label && (store.liveTimer.durationSec > 0 || !!store.liveTimer.endsAt || store.liveTimer.remainingSec > 0) && store.liveTimer.label.toLowerCase() === blockTimerLabel.toLowerCase());
	const timerExpired = $derived(isThisTimer && store.liveRemainingSec === 0 && !!(store.liveTimer?.expired || store.liveTimer?.running));
	const timerWarn = $derived(isThisTimer && store.liveRemainingSec > 0 && store.liveRemainingSec <= 30 && !!store.liveTimer?.running);

	function startBlockTimer(mins: number) {
		timerMenuOpen = false;
		store.onStartTimer?.(Math.max(1, Math.min(180, Math.round(mins) || 2)), blockTimerLabel);
	}

	let votePick = $state<'agree' | 'tweak' | 'disagree'>('agree');
	let voteReason = $state('');
	let voteSaved = $state(false);
	let voteHydrated = $state(false);
	let voteFocused = $state(false);
	$effect(() => {
		if (!dec) return;
		if (!voteHydrated) {
			voteHydrated = true;
			if (dec.myVote) { votePick = dec.myVote.vote; voteReason = dec.myVote.reason; voteSaved = true; }
		} else if (!voteFocused && voteSaved && dec.myVote) {
			if (dec.myVote.vote !== votePick) votePick = dec.myVote.vote;
			if (dec.myVote.reason !== voteReason) voteReason = dec.myVote.reason;
		}
	});

	function shortName(full: string, allList: LiveAttendee[]): string {
		const parts = full.trim().split(/\s+/);
		const first = parts[0] || full;
		const dup = allList.filter((a) => (a.name.trim().split(/\s+/)[0] || '').toLowerCase() === first.toLowerCase()).length > 1;
		return dup && parts.length > 1 ? `${first} ${parts[parts.length - 1][0]}.` : first;
	}

	const submittedIds = $derived(
		kind === 'ask' && round ? new Set(round.submittedMemberIds ?? round.entries.map((e) => e.memberId)) :
		kind === 'decision' && dec ? new Set(dec.votes.map((v) => v.memberId)) : new Set<number>()
	);
	const tracked = $derived.by(() => {
		const all = store.attendees ?? [];
		const here = all.filter((a) => a.status === 'present' || a.status === 'late');
		return here.length ? here : all.filter((a) => a.status !== 'absent' && a.status !== 'excused');
	});
	const submitted = $derived(tracked.filter((a) => submittedIds.has(a.id)));
	const waiting = $derived(tracked.filter((a) => !submittedIds.has(a.id)));
	const showTracker = $derived(tracked.length > 0 && ((kind === 'ask' && round && !round.closed) || (kind === 'decision' && dec && dec.status === 'proposed')));

	async function runAction(payload: Record<string, unknown>) {
		busy = true;
		err = '';
		try { return await onPost(payload); }
		catch (e) { err = e instanceof Error ? e.message : 'Action failed.'; return false; }
		finally { busy = false; }
	}
</script>

{#snippet timerCtl()}
	{#if isThisTimer && store.liveTimer}
		<span class="ab-tpill" class:warn={timerWarn} class:exp={timerExpired}>
			<b>{formatCountdown(store.liveRemainingSec)}</b>
			{#if canManage}
				{#if store.liveTimer.running}<button type="button" class="ab-tc" onclick={() => store.onPauseTimer?.()}>⏸</button>
				{:else if store.liveRemainingSec > 0}<button type="button" class="ab-tc" onclick={() => store.onResumeTimer?.()}>▶</button>{/if}
				<button type="button" class="ab-tc" onclick={() => store.onAddMinute?.()}>+1m</button>
				<button type="button" class="ab-tc" onclick={() => store.onClearTimer?.()}>×</button>
			{/if}
		</span>
	{:else if canManage}
		<button type="button" class="ab-btn ghost" onclick={() => (timerMenuOpen = !timerMenuOpen)}>Timer</button>
	{/if}
{/snippet}

{#snippet timerBar()}
	{#if timerMenuOpen && canManage}
		<form class="ab-row" onsubmit={(e) => { e.preventDefault(); startBlockTimer(timerCustomMin); }}>
			{#each [1, 2, 3, 5] as m}<button type="button" class="ab-btn" onclick={() => startBlockTimer(m)}>{m}m</button>{/each}
			<input type="number" min="1" max="180" bind:value={timerCustomMin} style="width:54px" aria-label="Minutes" />
			<button type="submit" class="ab-btn pri">Start</button>
			<button type="button" class="ab-x" onclick={() => (timerMenuOpen = false)}>×</button>
		</form>
	{/if}
{/snippet}

{#snippet tracker()}
	{#if showTracker}
		<div class="ab-track">
			{#if waiting.length === 0 && submitted.length > 0}
				<span class="ab-done">✓ All {submitted.length} responded</span>
			{:else}
				{#if waiting.length}<div class="ab-trow"><span class="muted">Waiting ({waiting.length}):</span>{#each waiting as p (p.id)}<span class="ab-chip">{shortName(p.name, tracked)}</span>{/each}</div>{/if}
				{#if submitted.length}<div class="ab-trow"><span class="ab-done">Done ({submitted.length}):</span>{#each submitted as p (p.id)}<span class="ab-chip done">✓ {shortName(p.name, tracked)}</span>{/each}</div>{/if}
			{/if}
		</div>
	{/if}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="ab-card" class:dec={kind === 'decision'} class:active={dec?.status === 'active'} class:rejected={dec?.status === 'rejected'} class:present={inPresent} contenteditable="false" onmousedown={(e) => e.stopPropagation()}>
	{#if kind === 'ask'}
		{#if !round}
			<div class="ab-head"><span>Question #{blockId}</span>{#if canManage && onRemove}<button type="button" class="ab-x" onclick={onRemove}>×</button>{/if}</div>
		{:else}
			<div class="ab-head">
				<span class="ab-tag ask">Ask</span>
				<span class="muted">{round.revealed ? 'Revealed' : 'Hidden'} · {tracked.length ? `${submitted.length}/${tracked.length}` : round.submittedCount}</span>
				<div class="ab-acts">
					{@render timerCtl()}
					{#if canManage}
						{#if !round.revealed}<button type="button" class="ab-btn pri" disabled={busy} onclick={() => runAction({ action: 'round_reveal', roundId: round.id })}>Reveal all</button>
						{:else if !round.closed}<button type="button" class="ab-btn" disabled={busy} onclick={() => runAction({ action: 'round_close', roundId: round.id })}>Lock</button>
						{:else}<button type="button" class="ab-btn" disabled={busy} onclick={() => runAction({ action: 'round_reopen', roundId: round.id })}>Reopen</button>{/if}
						{#if onRemove && !inPresent}<button type="button" class="ab-x" onclick={onRemove}>×</button>{/if}
					{/if}
				</div>
			</div>
			<p class="ab-title">{round.prompt}</p>
			{@render timerBar()}
			{#if !round.revealed}{@render tracker()}{/if}
			{#if err}<p class="ab-err">{err}</p>{/if}
			{#if !round.closed}
				<form class="ab-row" onsubmit={async (e) => { e.preventDefault(); if (askText.trim() && await runAction({ action: 'entry_submit', roundId: round.id, vote: '', body: askText.trim() })) askSaved = true; }}>
					<input type="text" maxlength="600" placeholder="Your answer…" bind:value={askText} onfocus={() => (askFocused = true)} onblur={() => (askFocused = false)} oninput={() => (askSaved = false)} />
					<button type="submit" class="ab-btn pri" disabled={busy || !askText.trim() || (askSaved && askText.trim() === (round.myEntry?.body ?? '').trim())}>
						{askSaved && askText.trim() === (round.myEntry?.body ?? '').trim() ? 'Saved ✓' : round.myEntry ? 'Update' : 'Submit'}
					</button>
				</form>
			{/if}
			{#if round.revealed}
				{#if round.entries.length}
					<ul class="ab-list">
						{#each round.entries as entry (entry.id)}
							<li class="ab-item">
								<button type="button" class="ab-up" class:on={entry.iUpvoted} disabled={busy || round.closed} onclick={() => runAction({ action: 'entry_upvote', entryId: entry.id })}>▲ {entry.upvotes}</button>
								<span><strong>{entry.name}:</strong> {entry.body}</span>
							</li>
						{/each}
					</ul>
				{:else}<span class="muted">No answers yet.</span>{/if}
			{/if}
		{/if}
	{:else if !dec}
		<div class="ab-head"><span>Decision #{blockId}</span>{#if canManage && onRemove}<button type="button" class="ab-x" onclick={onRemove}>×</button>{/if}</div>
	{:else}
		<div class="ab-head">
			<span class="ab-tag" class:good={dec.status === 'active'} class:warn={dec.status === 'proposed'} class:bad={dec.status === 'rejected'}>
				{statusLabel(dec.status)}
			</span>
			{#if (dec.canManage || dec.isPresident) && store.decisionOptions?.length}
				<select
					class="ab-scope"
					aria-label="Assigned team"
					disabled={busy}
					value={encodeDecisionTarget(dec.scope as 'club' | 'all_leads' | 'exec' | 'team', dec.teamId)}
					onchange={(e) => runAction({ action: 'decision_update_scope', decisionId: dec.id, target: e.currentTarget.value })}
				>
					{#each store.decisionOptions as opt (opt.value)}
						<option value={opt.value}>{opt.label}</option>
					{/each}
				</select>
			{:else}
				<span class="muted">{dec.scopeLabel}</span>
			{/if}
			{#if dec.stats.total > 0}<span class="muted" style="font-variant-numeric:tabular-nums">{dec.stats.agree} Yes · {dec.stats.tweak} Refine · {dec.stats.disagree} No</span>{/if}
			<div class="ab-acts">
				{@render timerCtl()}
				<a class="ab-lnk" href="/decisions/{dec.id}" target="_blank" rel="noopener noreferrer">#{dec.id} ↗</a>
				{#if canManage && onRemove && !inPresent}<button type="button" class="ab-x" onclick={onRemove}>×</button>{/if}
			</div>
		</div>
		<p class="ab-title">{dec.title}</p>
		{#if dec.rule && dec.rule.trim() !== dec.title.trim()}<p class="muted" style="margin:0">{dec.rule}</p>{/if}
		{@render timerBar()}
		{#if dec.status === 'proposed'}{@render tracker()}{/if}
		{#if err}<p class="ab-err">{err}</p>{/if}
		{#if dec.canVote}
			<form class="ab-vform" onsubmit={async (e) => { e.preventDefault(); if (!voteReason.trim()) { err = 'Add a short reason.'; return; } if (await runAction({ action: 'decision_vote', decisionId: dec.id, vote: votePick, reason: voteReason.trim() })) voteSaved = true; }}>
				<div class="ab-picks">
					{#each (['agree', 'tweak', 'disagree'] as const) as ch}
						<button type="button" class="ab-pick" class:on={votePick === ch} data-v={ch} onclick={() => { votePick = ch; voteSaved = false; }}>{voteLabel(ch)}</button>
					{/each}
				</div>
				<div class="ab-row">
					<input type="text" maxlength="500" required placeholder="Why?" bind:value={voteReason} onfocus={() => (voteFocused = true)} onblur={() => (voteFocused = false)} oninput={() => (voteSaved = false)} />
					<button type="submit" class="ab-btn pri" disabled={busy || !voteReason.trim()}>{voteSaved ? 'Saved ✓' : dec.myVote ? 'Update' : 'Vote'}</button>
				</div>
			</form>
		{/if}
		{#if dec.votes.length}
			<ul class="ab-list">
				{#each dec.votes as v (v.id)}
					<li class="ab-item">
						<span class="ab-vtag" data-v={v.vote}>{voteLabel(v.vote)}</span>
						<span><strong>{v.name}:</strong> {v.reason || '—'}</span>
					</li>
				{/each}
			</ul>
		{/if}
		<div class="ab-head">
			<span class="muted">
				{#if dec.status === 'proposed'}
					{dec.stats.hasMajority ? `Majority (${dec.stats.agree}/${dec.stats.total})` : `Needs >50% Yes (${dec.stats.agree}/${dec.stats.total})`}
				{:else if dec.decidedHow}
					{decidedHowLabel(dec.decidedHow)}{dec.ownerName ? ` · ${dec.ownerName}` : ''}
				{/if}
			</span>
			{#if dec.status === 'proposed' && (dec.canManage || dec.isPresident)}
				<div class="ab-acts">
					{#if dec.stats.hasMajority || dec.isPresident}
						<button type="button" class="ab-btn good" disabled={busy} onclick={() => runAction({ action: 'decision_confirm', decisionId: dec.id })}>Decide Yes</button>
					{/if}
					<button type="button" class="ab-btn bad" disabled={busy} onclick={() => runAction({ action: 'decision_reject', decisionId: dec.id })}>Decide No</button>
				</div>
			{/if}
		</div>
	{/if}
</div>

<style>
	.ab-card { margin: 10px 0; padding: 12px 14px; border-radius: 10px; border: 1px solid var(--line-strong); border-left: 3px solid var(--blue); background: color-mix(in srgb, var(--surface-2) 82%, var(--bg)); display: grid; gap: 8px; font-size: 0.9rem; line-height: 1.45; user-select: text; }
	.ab-card.present { font-size: 0.98rem; padding: 14px 18px; }
	.ab-card.dec { border-left-color: var(--warn); }
	.ab-card.active { border-left-color: var(--good); }
	.ab-card.rejected { border-left-color: var(--danger); }
	.ab-head, .ab-acts, .ab-row, .ab-trow, .ab-picks { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
	.ab-acts { margin-left: auto; }
	.ab-row input[type='text'] { flex: 1 1 200px; min-width: 0; padding: 6px 10px; font-size: 0.88rem; }
	.ab-title { margin: 0; font-weight: 600; font-size: 0.98rem; color: var(--fg); }
	.ab-tag { padding: 2px 8px; border-radius: 999px; font-size: 0.72rem; font-weight: 700; background: var(--surface-3); color: var(--fg); }
	.ab-tag.ask { color: var(--blue); background: color-mix(in srgb, var(--blue) 15%, var(--surface)); }
	.ab-tag.good { color: var(--good); background: var(--good-surface); }
	.ab-tag.warn { color: var(--warn); background: var(--warn-surface); }
	.ab-tag.bad { color: var(--danger); background: var(--danger-surface); }
	.ab-btn { padding: 4px 10px; border-radius: 7px; border: 1px solid var(--line-strong); background: var(--surface); color: var(--fg); font: 600 0.8rem/1.2 var(--sans); cursor: pointer; }
	.ab-btn.ghost { background: transparent; border-color: transparent; color: var(--muted); }
	.ab-btn.pri { background: var(--primary); border-color: var(--primary); color: var(--primary-ink); }
	.ab-btn.good { background: var(--good-surface); border-color: var(--good); color: var(--good); }
	.ab-btn.bad { background: var(--danger-surface); border-color: var(--danger-border); color: var(--danger); }
	.ab-btn:disabled { opacity: 0.45; cursor: default; }
	.ab-scope { width: auto; min-height: 0; padding: 2px 24px 2px 8px; border-radius: 6px; border: 1px solid var(--line); background-color: var(--surface); color: var(--muted); font-size: 0.76rem; box-shadow: none; }
	.ab-scope:hover, .ab-scope:focus { color: var(--fg); border-color: var(--line-strong); }
	.ab-x { border: 0; background: transparent; color: var(--muted); font-size: 1rem; cursor: pointer; padding: 2px 5px; }
	.ab-lnk { font-size: 0.78rem; color: var(--muted); text-decoration: none; }
	.ab-err { margin: 0; font-size: 0.82rem; color: var(--danger); }
	.ab-track { display: grid; gap: 4px; font-size: 0.78rem; }
	.ab-done { color: var(--good); font-weight: 600; }
	.ab-chip { padding: 1px 7px; border-radius: 999px; background: var(--surface); border: 1px solid var(--line); color: var(--muted); }
	.ab-chip.done { color: var(--good); border-color: color-mix(in srgb, var(--good) 40%, var(--line)); }
	.ab-vform { display: grid; gap: 6px; }
	.ab-pick { flex: 1; padding: 5px 8px; border-radius: 7px; border: 1px solid var(--line-strong); background: var(--bg); color: var(--muted); font: 600 0.8rem/1.2 var(--sans); cursor: pointer; }
	.ab-pick.on[data-v='agree'] { border-color: var(--good); color: var(--good); background: var(--good-surface); }
	.ab-pick.on[data-v='tweak'] { border-color: var(--warn); color: var(--warn); background: var(--warn-surface); }
	.ab-pick.on[data-v='disagree'] { border-color: var(--danger); color: var(--danger); background: var(--danger-surface); }
	.ab-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 5px; }
	.ab-item { display: flex; align-items: baseline; gap: 8px; padding: 6px 8px; border-radius: 7px; background: var(--bg); font-size: 0.86rem; }
	.ab-up { flex: none; padding: 2px 6px; border-radius: 6px; border: 1px solid var(--line); background: var(--surface); color: var(--muted); font: 600 0.75rem/1 var(--mono); cursor: pointer; }
	.ab-up.on { border-color: var(--blue); color: var(--blue); }
	.ab-vtag { flex: none; font-size: 0.74rem; font-weight: 700; min-width: 50px; }
	.ab-vtag[data-v='agree'] { color: var(--good); }
	.ab-vtag[data-v='tweak'] { color: var(--warn); }
	.ab-vtag[data-v='disagree'] { color: var(--danger); }
	.ab-tpill { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 999px; background: var(--surface); border: 1px solid var(--line-strong); font: 600 0.78rem/1 var(--mono); }
	.ab-tpill.warn { color: var(--warn); border-color: var(--warn); }
	.ab-tpill.exp { color: var(--danger); border-color: var(--danger); }
	.ab-tc { border: 0; background: transparent; color: inherit; cursor: pointer; padding: 0 3px; font-size: 0.75rem; }
</style>
