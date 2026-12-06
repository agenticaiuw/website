<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import {
		formatCountdown,
		roundToNoteHtml,
		type AgendaTimebox,
		type LiveRoundState,
		type LiveVoteChoice,
		type MeetingLiveSnapshot
	} from '$lib/agenda-timeboxes';

	let {
		meetingId,
		initialState,
		timeboxes = [],
		rosterCount = 0,
		inPresent = false,
		onInsertNotes
	}: {
		meetingId: number;
		initialState: MeetingLiveSnapshot;
		timeboxes?: AgendaTimebox[];
		rosterCount?: number;
		inPresent?: boolean;
		onInsertNotes?: (html: string) => void;
	} = $props();

	let snap = $state<MeetingLiveSnapshot>({
		serverNow: '',
		canManage: false,
		timer: { label: '', durationSec: 0, endsAt: '', remainingSec: 0, running: false, expired: false },
		activeRound: null,
		recentRounds: []
	});
	// Clock skew offset (serverMs - localMs) so countdowns match across TV, laptops, and phones.
	let clockOffsetMs = $state(0);
	let nowMs = $state(Date.now());
	let busy = $state(false);
	let errMsg = $state('');

	// Optional launcher UI state (hidden by default so simple meetings stay uncluttered).
	let panel = $state<'none' | 'timer' | 'round'>('none');
	let customMinutes = $state(5);
	let timerLabelDraft = $state('');
	let roundKind = $state<'input' | 'vote'>('vote');
	let roundPrompt = $state('');
	let roundTimerMin = $state<number>(0);

	// Attendee submission state for the active round.
	let myVote = $state<LiveVoteChoice>('');
	let myBody = $state('');
	let lastSyncedRoundId = $state(0);
	let submitting = $state(false);
	let savedFlash = $state(false);
	let insertedRoundId = $state(0);
	let lastChimedEndsAt = '';

	function applySnapshot(next: MeetingLiveSnapshot) {
		snap = next;
		const serverMs = Date.parse(next.serverNow);
		if (Number.isFinite(serverMs)) {
			clockOffsetMs = serverMs - Date.now();
		}
		const r = next.activeRound;
		if (!r) {
			lastSyncedRoundId = 0;
			myVote = '';
			myBody = '';
			savedFlash = false;
		} else if (r.id !== lastSyncedRoundId) {
			lastSyncedRoundId = r.id;
			myVote = r.myEntry?.vote ?? '';
			myBody = r.myEntry?.body ?? '';
			savedFlash = !!r.myEntry;
		}
	}

	// Sync initial SSR state when meetingId changes.
	let hydratedMeetingId = $state(0);
	$effect(() => {
		if (meetingId !== hydratedMeetingId && initialState) {
			hydratedMeetingId = meetingId;
			applySnapshot(initialState);
		}
	});

	const canManage = $derived(snap.canManage);
	const timer = $derived(snap.timer);
	const round = $derived(snap.activeRound);
	const hasTimer = $derived(timer.durationSec > 0 || !!timer.endsAt || timer.remainingSec > 0);
	const totalPlannedMin = $derived(timeboxes.reduce((sum, tb) => sum + tb.minutes, 0));

	const liveRemainingSec = $derived.by(() => {
		if (!hasTimer) return 0;
		if (timer.running && timer.endsAt) {
			const endMs = Date.parse(timer.endsAt);
			if (Number.isFinite(endMs)) {
				return Math.max(0, Math.ceil((endMs - (nowMs + clockOffsetMs)) / 1000));
			}
		}
		return Math.max(0, timer.remainingSec);
	});

	const timerExpired = $derived(hasTimer && liveRemainingSec === 0 && (timer.expired || timer.running));
	const timerWarning = $derived(hasTimer && liveRemainingSec > 0 && liveRemainingSec <= 30 && timer.running);
	const timerPct = $derived(timer.durationSec > 0 ? Math.min(100, Math.max(0, (liveRemainingSec / timer.durationSec) * 100)) : 0);

	// Soft two-tone chime once when timer hits 00:00 (only on Presentation screen or if host/lead initiated).
	function playSoftChime() {
		if (typeof window === 'undefined') return;
		try {
			const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			if (!Ctx) return;
			const ctx = new Ctx();
			const beep = (freq: number, start: number, dur: number) => {
				const osc = ctx.createOscillator();
				const gain = ctx.createGain();
				osc.type = 'sine';
				osc.frequency.value = freq;
				gain.gain.setValueAtTime(0.001, start);
				gain.gain.exponentialRampToValueAtTime(0.09, start + 0.02);
				gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
				osc.connect(gain);
				gain.connect(ctx.destination);
				osc.start(start);
				osc.stop(start + dur + 0.02);
			};
			const t = ctx.currentTime;
			beep(587.33, t, 0.22);
			beep(880, t + 0.24, 0.32);
			setTimeout(() => ctx.close().catch(() => {}), 800);
		} catch {
			// Ignore blocked audio context.
		}
	}

	$effect(() => {
		if (timerExpired && timer.endsAt && timer.endsAt !== lastChimedEndsAt && (inPresent || canManage)) {
			lastChimedEndsAt = timer.endsAt;
			playSoftChime();
		}
	});

	async function postLive(payload: Record<string, unknown>) {
		busy = true;
		errMsg = '';
		try {
			const res = await fetch(`/meetings/${meetingId}/live`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify(payload)
			});
			const data = (await res.json().catch(() => null)) as (MeetingLiveSnapshot & { error?: string }) | null;
			if (!res.ok) {
				errMsg = data?.error || 'Could not update live meeting state.';
				return false;
			}
			if (data) applySnapshot(data);
			return true;
		} catch {
			errMsg = 'Network error — try again.';
			return false;
		} finally {
			busy = false;
		}
	}

	async function pollLive() {
		if (typeof document !== 'undefined' && document.hidden) return;
		try {
			const res = await fetch(`/meetings/${meetingId}/live`, { headers: { accept: 'application/json' } });
			if (res.ok) {
				const data = (await res.json()) as MeetingLiveSnapshot;
				applySnapshot(data);
			}
		} catch {
			// Ignore transient polling errors.
		}
	}

	/** Allow parent/SlashMenu to launch a round or timer directly from an agenda line. */
	export function openRoundLauncher(kind: 'input' | 'vote', prefillPrompt = '', suggestedTimerMin = 0) {
		roundKind = kind;
		roundPrompt = prefillPrompt.trim().slice(0, 240);
		roundTimerMin = suggestedTimerMin || (kind === 'input' ? 2 : 0);
		panel = 'round';
	}

	export function openTimerLauncher(prefillLabel = '', minutes = 5) {
		timerLabelDraft = prefillLabel.trim().slice(0, 120);
		customMinutes = minutes;
		panel = 'timer';
	}

	async function startPresetTimer(minutes: number, label = '') {
		const ok = await postLive({ action: 'timer_start', durationSec: minutes * 60, label });
		if (ok) panel = 'none';
	}

	async function handleStartRound(e: SubmitEvent) {
		e.preventDefault();
		if (!roundPrompt.trim()) {
			errMsg = 'Enter a question or proposal.';
			return;
		}
		const ok = await postLive({
			action: 'round_start',
			kind: roundKind,
			prompt: roundPrompt.trim(),
			timerSec: roundTimerMin > 0 ? roundTimerMin * 60 : 0
		});
		if (ok) {
			roundPrompt = '';
			panel = 'none';
		}
	}

	async function submitEntry(e?: Event) {
		e?.preventDefault();
		if (!round || round.closed || submitting) return;
		if (round.kind === 'vote' && !myVote) {
			errMsg = 'Pick 👍 Agree, ✋ Tweak, or 👎 Concern first.';
			return;
		}
		if (round.kind === 'input' && !myBody.trim()) {
			errMsg = 'Write a short response first.';
			return;
		}
		submitting = true;
		errMsg = '';
		try {
			const ok = await postLive({
				action: 'entry_submit',
				roundId: round.id,
				vote: round.kind === 'vote' ? myVote : '',
				body: myBody.trim()
			});
			if (ok) savedFlash = true;
		} finally {
			submitting = false;
		}
	}

	function pickVote(choice: LiveVoteChoice) {
		myVote = choice;
		savedFlash = false;
		// Instant save for "up" when no note typed, or allow optional reason before/after saving.
		void submitEntry();
	}

	function insertActiveRoundIntoNotes(r: LiveRoundState) {
		if (!onInsertNotes) return;
		onInsertNotes(roundToNoteHtml(r));
		insertedRoundId = r.id;
	}

	let tickTimer: ReturnType<typeof setInterval> | null = null;
	let pollTimer: ReturnType<typeof setInterval> | null = null;

	onMount(() => {
		tickTimer = setInterval(() => {
			nowMs = Date.now();
		}, 500);
		// Faster sync (2.5s) while a timer or live round is running; quiet background check (8s) otherwise so attendees see new rounds promptly.
		const schedulePoll = () => {
			const ms = hasTimer || round ? 2500 : 8000;
			pollTimer = setTimeout(async () => {
				await pollLive();
				schedulePoll();
			}, ms);
		};
		schedulePoll();
	});

	onDestroy(() => {
		if (tickTimer) clearInterval(tickTimer);
		if (pollTimer) clearTimeout(pollTimer);
	});
</script>

{#snippet timerControls()}
	{#if hasTimer}
		<div class="live-timer-pill" class:is-warn={timerWarning} class:is-expired={timerExpired} class:is-present={inPresent}>
			<div class="live-timer-main">
				<span class="live-clock">{formatCountdown(liveRemainingSec)}</span>
				{#if timerExpired}
					<span class="live-expired-tag">TIME’S UP</span>
				{:else if timer.label}
					<span class="live-timer-label">{timer.label}</span>
				{/if}
			</div>
			{#if canManage}
				<div class="live-timer-btns">
					{#if timer.running}
						<button type="button" class="live-mini-btn" disabled={busy} onclick={() => postLive({ action: 'timer_pause' })}>Pause</button>
					{:else if liveRemainingSec > 0}
						<button type="button" class="live-mini-btn" disabled={busy} onclick={() => postLive({ action: 'timer_resume' })}>Resume</button>
					{/if}
					<button type="button" class="live-mini-btn" disabled={busy} onclick={() => postLive({ action: 'timer_add', deltaSec: 60 })}>+1m</button>
					<button type="button" class="live-mini-btn" disabled={busy} onclick={() => postLive({ action: 'timer_clear' })} aria-label="Clear timer">×</button>
				</div>
			{/if}
			{#if timer.durationSec > 0}
				<div class="live-timer-bar" aria-hidden="true">
					<span style="width: {timerPct}%;"></span>
				</div>
			{/if}
		</div>
	{/if}
{/snippet}

<div class="live-wrap" class:live-present={inPresent}>
	<!-- Optional launcher triggers (only shown to hosts/leads, and stay compact so default meetings remain clean) -->
	{#if canManage || hasTimer}
		<div class="live-strip">
			{@render timerControls()}
			{#if canManage}
				<div class="live-launchers">
					<button
						type="button"
						class="btn small ghost"
						class:live-btn-active={panel === 'timer'}
						onclick={() => (panel = panel === 'timer' ? 'none' : 'timer')}
					>
						{hasTimer ? 'Switch timer' : 'Timer'}
					</button>
					<button
						type="button"
						class="btn small ghost"
						class:live-btn-active={panel === 'round'}
						onclick={() => (panel = panel === 'round' ? 'none' : 'round')}
					>
						{round ? 'New round' : 'Vote / Input'}
					</button>
				</div>
			{/if}
		</div>
	{/if}

	{#if errMsg}
		<p class="live-err" role="alert">{errMsg}</p>
	{/if}

	<!-- Optional Timer Drawer -->
	{#if canManage && panel === 'timer'}
		<div class="live-drawer">
			<div class="live-drawer-head">
				<strong>Optional countdown timer</strong>
				<span class="hint">Visible to everyone on this meeting page</span>
			</div>
			{#if timeboxes.length > 0}
				<div class="live-timeboxes">
					<div class="live-sublabel">From this agenda ({totalPlannedMin} min total)</div>
					<div class="live-tb-list">
						{#each timeboxes as tb (tb.id)}
							<button
								type="button"
								class="live-tb-chip"
								disabled={busy}
								onclick={() => startPresetTimer(tb.minutes, tb.label)}
							>
								<span class="live-tb-min">{tb.minutes}m</span>
								<span class="live-tb-name">{tb.label}</span>
							</button>
						{/each}
					</div>
				</div>
			{/if}
			<div class="live-presets">
				{#each [2, 3, 5, 10, 15] as mins}
					<button
						type="button"
						class="btn small"
						disabled={busy}
						onclick={() => startPresetTimer(mins, timerLabelDraft)}
					>{mins}m</button>
				{/each}
			</div>
			<form
				class="live-custom-timer"
				onsubmit={(e) => {
					e.preventDefault();
					startPresetTimer(Math.max(1, Math.min(180, Number(customMinutes) || 5)), timerLabelDraft);
				}}
			>
				<input
					type="text"
					placeholder="Optional topic label…"
					maxlength="120"
					bind:value={timerLabelDraft}
				/>
				<input
					type="number"
					min="1"
					max="180"
					class="live-min-input"
					aria-label="Minutes"
					bind:value={customMinutes}
				/>
				<span class="hint">min</span>
				<button type="submit" class="btn small primary" disabled={busy}>Start</button>
			</form>
		</div>
	{/if}

	<!-- Optional Live Round Launcher (Silent Input or Simultaneous Thumb Vote) -->
	{#if canManage && panel === 'round'}
		<form class="live-drawer" onsubmit={handleStartRound}>
			<div class="live-drawer-head">
				<strong>Start an in-Hub live round</strong>
				<span class="hint">Hidden until you reveal so nobody anchors on the first voice</span>
			</div>
			<div class="live-kind-row">
				<div class="seg" role="group" aria-label="Round type">
					<button type="button" class:active={roundKind === 'vote'} onclick={() => (roundKind = 'vote')}>👍 Thumb vote</button>
					<button type="button" class:active={roundKind === 'input'} onclick={() => (roundKind = 'input')}>✍️ Silent input</button>
				</div>
				<div class="live-timer-opt" role="group" aria-label="Optional timer">
					<span class="hint">Timer:</span>
					{#each [0, 2, 3, 5] as m}
						<button
							type="button"
							class="live-mini-btn"
							class:active={roundTimerMin === m}
							onclick={() => (roundTimerMin = m)}
						>{m === 0 ? 'None' : `${m}m`}</button>
					{/each}
				</div>
			</div>
			<input
				type="text"
				placeholder={roundKind === 'vote' ? 'Proposal to vote on (e.g. "Weekly Sunday team-goals announcement?")' : 'Prompt for silent input (e.g. "Top concern or tweak to the Git/PR workflow?")'}
				maxlength="240"
				bind:value={roundPrompt}
				required
			/>
			{#if timeboxes.length > 0}
				<div class="live-prefill-row">
					<span class="hint">Prefill:</span>
					{#each timeboxes.slice(0, 5) as tb (tb.id)}
						<button type="button" class="live-prefill-chip" onclick={() => (roundPrompt = tb.label)}>{tb.label}</button>
					{/each}
				</div>
			{/if}
			<div class="live-drawer-actions">
				<button type="submit" class="btn small primary" disabled={busy}>
					{roundKind === 'vote' ? 'Start thumb vote' : 'Start silent input'}
				</button>
				<button type="button" class="btn small ghost" onclick={() => (panel = 'none')}>Cancel</button>
			</div>
		</form>
	{/if}

	<!-- Active Live Round Card (visible to EVERY attendee on the meeting page & on the big TV) -->
	{#if round}
		<section class="live-round-card" aria-label={round.kind === 'vote' ? 'Live thumb vote' : 'Live silent input'}>
			<header class="live-round-head">
				<div class="live-round-title-group">
					<span class="live-badge" class:is-vote={round.kind === 'vote'}>
						{round.kind === 'vote' ? 'Thumb vote' : 'Silent input'}
					</span>
					<span class="live-status-pill" class:is-revealed={round.revealed}>
						{#if round.revealed}
							Revealed · {round.submittedCount}{rosterCount > 0 ? `/${rosterCount}` : ''}
						{:else}
							Hidden · {round.submittedCount}{rosterCount > 0 ? `/${rosterCount}` : ''} {round.kind === 'vote' ? 'voted' : 'submitted'}
						{/if}
					</span>
				</div>
				{#if canManage}
					<div class="live-round-controls">
						{#if !round.revealed}
							<button
								type="button"
								class="btn small primary"
								disabled={busy}
								onclick={() => postLive({ action: 'round_reveal', roundId: round.id })}
							>Reveal all</button>
						{:else if onInsertNotes}
							<button
								type="button"
								class="btn small"
								onclick={() => insertActiveRoundIntoNotes(round)}
							>{insertedRoundId === round.id ? 'Added to notes ✓' : 'Insert into notes'}</button>
						{/if}
						<button
							type="button"
							class="btn small ghost"
							disabled={busy}
							onclick={() => postLive({ action: 'round_close', roundId: round.id })}
						>End round</button>
					</div>
				{/if}
			</header>

			<p class="live-round-prompt">{round.prompt}</p>

			<!-- Attendee Response Area (shown while round is open, hidden on Presentation TV so screen stays clean for the room) -->
			{#if !round.closed && !inPresent}
				{#if round.kind === 'vote'}
					<div class="live-vote-pad">
						<div class="live-vote-choices" role="group" aria-label="Your vote">
							<button
								type="button"
								class="vote-pill vote-up"
								class:selected={myVote === 'up'}
								disabled={submitting}
								onclick={() => pickVote('up')}
							>👍 Agree</button>
							<button
								type="button"
								class="vote-pill vote-sideways"
								class:selected={myVote === 'sideways'}
								disabled={submitting}
								onclick={() => pickVote('sideways')}
							>✋ Tweak</button>
							<button
								type="button"
								class="vote-pill vote-down"
								class:selected={myVote === 'down'}
								disabled={submitting}
								onclick={() => pickVote('down')}
							>👎 Concern</button>
						</div>
						<form class="live-vote-note" onsubmit={submitEntry}>
							<input
								type="text"
								maxlength="400"
								placeholder="Optional 1-line tweak or concern (especially for ✋ / 👎)…"
								bind:value={myBody}
								oninput={() => (savedFlash = false)}
							/>
							<button type="submit" class="btn small" disabled={submitting || !myVote}>
								{savedFlash ? 'Saved ✓' : 'Save note'}
							</button>
						</form>
					</div>
				{:else}
					<form class="live-input-pad" onsubmit={submitEntry}>
						<textarea
							rows="2"
							maxlength="1000"
							placeholder="Write your concrete take, tweak, or concern here (hidden until revealed)…"
							bind:value={myBody}
							oninput={() => (savedFlash = false)}
						></textarea>
						<div class="live-input-foot">
							<span class="hint">{savedFlash ? 'Submitted — hidden until revealed (you can edit anytime).' : 'Stays inside the Hub — no Discord needed.'}</span>
							<button type="submit" class="btn small primary" disabled={submitting || !myBody.trim()}>
								{savedFlash ? 'Update' : 'Submit'}
							</button>
						</div>
					</form>
				{/if}
			{/if}

			<!-- Blind Waiting State (shown on Presentation TV before reveal) -->
			{#if !round.revealed && inPresent}
				<div class="live-blind-banner">
					<span>Open this meeting on your phone or laptop in the Hub to {round.kind === 'vote' ? 'vote' : 'submit'} — answers stay hidden until Reveal.</span>
				</div>
			{/if}

			<!-- Revealed Results -->
			{#if round.revealed}
				{#if round.kind === 'vote'}
					{@const counts = round.counts ?? { up: 0, sideways: 0, down: 0 }}
					{@const totalVotes = counts.up + counts.sideways + counts.down}
					<div class="vote-tally">
						<div class="vote-bar-row">
							<span class="vote-stat vote-stat-up">👍 Agree <strong>{counts.up}</strong></span>
							<span class="vote-stat vote-stat-sideways">✋ Tweak <strong>{counts.sideways}</strong></span>
							<span class="vote-stat vote-stat-down">👎 Concern <strong>{counts.down}</strong></span>
						</div>
						{#if totalVotes > 0}
							<div class="vote-meter" aria-hidden="true">
								{#if counts.up > 0}<span class="meter-up" style="width: {(counts.up / totalVotes) * 100}%;"></span>{/if}
								{#if counts.sideways > 0}<span class="meter-sideways" style="width: {(counts.sideways / totalVotes) * 100}%;"></span>{/if}
								{#if counts.down > 0}<span class="meter-down" style="width: {(counts.down / totalVotes) * 100}%;"></span>{/if}
							</div>
						{/if}
					</div>
					{#if round.entries.length > 0}
						{@const speakFirst = round.entries.filter((e) => e.vote === 'down' || e.vote === 'sideways')}
						{@const agrees = round.entries.filter((e) => e.vote === 'up')}
						{#if speakFirst.length > 0}
							<ul class="live-entries">
								{#each speakFirst as e (e.id)}
									<li class="live-entry" class:entry-down={e.vote === 'down'} class:entry-sideways={e.vote === 'sideways'}>
										<span class="entry-icon" aria-hidden="true">{e.vote === 'down' ? '👎' : '✋'}</span>
										<div class="entry-copy">
											<strong>{e.name}</strong>
											{#if e.body.trim()}<span>{e.body}</span>{:else}<span class="hint">{e.vote === 'down' ? 'Concern' : 'Has a tweak'}</span>{/if}
										</div>
									</li>
								{/each}
							</ul>
						{/if}
						{#if agrees.length > 0}
							<p class="agree-list">
								<strong>👍 Agree ({agrees.length}):</strong>
								{#each agrees as e, i (e.id)}{#if i > 0}{', '}{/if}{e.name}{#if e.body.trim()}{' '}({e.body.trim()}){/if}{/each}
							</p>
						{/if}
					{:else}
						<p class="hint" style="margin: 0;">No votes submitted yet.</p>
					{/if}
				{:else}
					{#if round.entries.length > 0}
						<ul class="live-entries">
							{#each round.entries as e (e.id)}
								<li class="live-entry">
									<button
										type="button"
										class="upvote-btn"
										class:upvoted={e.iUpvoted}
										disabled={round.closed}
										onclick={() => postLive({ action: 'entry_upvote', entryId: e.id })}
										title="Upvote this point"
									>
										<span aria-hidden="true">▲</span>
										<span>{e.upvotes}</span>
									</button>
									<div class="entry-copy">
										<strong>{e.name}</strong>
										<span>{e.body}</span>
									</div>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="hint" style="margin: 0;">No responses submitted yet.</p>
					{/if}
				{/if}
			{/if}
		</section>
	{/if}

	<!-- Compact history of earlier rounds in this meeting (only if any exist & not presenting) -->
	{#if snap.recentRounds.length > 0 && !inPresent}
		<details class="live-history">
			<summary>Earlier rounds ({snap.recentRounds.length})</summary>
			<ul class="live-history-list">
				{#each snap.recentRounds as hr (hr.id)}
					<li>
						<span class="live-history-main">
							<span class="live-badge small" class:is-vote={hr.kind === 'vote'}>{hr.kind === 'vote' ? 'Vote' : 'Input'}</span>
							<span>{hr.prompt}</span>
							{#if hr.counts}
								<span class="hint">👍 {hr.counts.up} · ✋ {hr.counts.sideways} · 👎 {hr.counts.down}</span>
							{:else}
								<span class="hint">{hr.submittedCount} responses</span>
							{/if}
						</span>
						{#if canManage}
							<button type="button" class="live-mini-btn" disabled={busy} onclick={() => postLive({ action: 'round_reopen', roundId: hr.id })}>Open</button>
						{/if}
					</li>
				{/each}
			</ul>
		</details>
	{/if}
</div>

<style>
	.live-wrap {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.live-strip {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
	}
	.live-launchers {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		margin-left: auto;
	}
	.live-btn-active {
		background: var(--surface-2);
		border-color: var(--line-strong);
		color: var(--fg);
	}
	.live-timer-pill {
		position: relative;
		overflow: hidden;
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		padding: 6px 12px 9px;
		border-radius: 10px;
		border: 1px solid var(--line-strong);
		background: color-mix(in srgb, var(--surface-2) 85%, var(--bg));
	}
	.live-timer-pill.is-present {
		padding: 10px 16px 13px;
		border-radius: 12px;
	}
	.live-timer-pill.is-warn {
		border-color: color-mix(in srgb, #f59e0b 55%, var(--line));
		background: color-mix(in srgb, #f59e0b 12%, var(--surface));
	}
	.live-timer-pill.is-expired {
		border-color: color-mix(in srgb, var(--accent) 65%, var(--line));
		background: color-mix(in srgb, var(--accent) 16%, var(--surface));
	}
	.live-timer-main {
		display: inline-flex;
		align-items: baseline;
		gap: 10px;
		min-width: 0;
	}
	.live-clock {
		font: 750 1.08rem/1 var(--mono);
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.02em;
		color: var(--fg);
	}
	.live-timer-pill.is-present .live-clock {
		font-size: 1.55rem;
	}
	.live-timer-pill.is-warn .live-clock {
		color: #fbbf24;
	}
	.live-timer-pill.is-expired .live-clock {
		color: #f87171;
	}
	.live-timer-label {
		font-size: 0.86rem;
		color: var(--muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 28ch;
	}
	.live-timer-pill.is-present .live-timer-label {
		font-size: 1rem;
		max-width: 40ch;
	}
	.live-expired-tag {
		font-size: 0.72rem;
		font-weight: 800;
		letter-spacing: 0.08em;
		color: #f87171;
	}
	.live-timer-btns {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.live-timer-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 3px;
		background: color-mix(in srgb, var(--line) 60%, transparent);
	}
	.live-timer-bar span {
		display: block;
		height: 100%;
		background: var(--blue, #60a5fa);
		transition: width 0.45s linear;
	}
	.live-timer-pill.is-warn .live-timer-bar span {
		background: #f59e0b;
	}
	.live-timer-pill.is-expired .live-timer-bar span {
		background: var(--accent);
	}
	.live-mini-btn {
		height: 24px;
		padding: 0 8px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: transparent;
		color: var(--muted);
		font: 600 0.75rem/1 var(--sans);
		cursor: pointer;
	}
	.live-mini-btn:hover:not(:disabled),
	.live-mini-btn.active {
		color: var(--fg);
		background: var(--raised);
		border-color: var(--line-strong);
	}
	.live-drawer {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 12px 14px;
		border-radius: 10px;
		border: 1px solid var(--line-strong);
		background: color-mix(in srgb, var(--surface-2) 70%, var(--bg));
	}
	.live-drawer-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 4px 12px;
	}
	.live-sublabel {
		font-size: 0.75rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--muted);
		margin-bottom: 6px;
	}
	.live-tb-list {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.live-tb-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 100%;
		padding: 5px 10px;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--fg);
		font: 500 0.82rem/1.25 var(--sans);
		cursor: pointer;
		text-align: left;
	}
	.live-tb-chip:hover:not(:disabled) {
		border-color: var(--blue, #60a5fa);
		background: var(--raised);
	}
	.live-tb-min {
		flex: none;
		padding: 1px 6px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--blue, #60a5fa) 18%, var(--surface-2));
		color: var(--blue, #60a5fa);
		font: 700 0.75rem/1.3 var(--mono);
	}
	.live-tb-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.live-presets {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.live-custom-timer {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.live-custom-timer input[type='text'] {
		flex: 1 1 180px;
	}
	.live-min-input {
		width: 72px;
	}
	.live-kind-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
	}
	.live-timer-opt {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
	}
	.live-prefill-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 5px;
	}
	.live-prefill-chip {
		padding: 3px 8px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--muted);
		font-size: 0.76rem;
		cursor: pointer;
		max-width: 28ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.live-prefill-chip:hover {
		color: var(--fg);
		border-color: var(--line-strong);
	}
	.live-drawer-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.live-err {
		margin: 0;
		font-size: 0.85rem;
		color: #f87171;
	}

	/* Active live round card */
	.live-round-card {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px 16px;
		border-radius: 12px;
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 36%, var(--line));
		background: color-mix(in srgb, var(--surface-2) 82%, var(--bg));
	}
	.live-present .live-round-card {
		padding: 18px 22px;
		gap: 14px;
	}
	.live-round-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
	}
	.live-round-title-group,
	.live-round-controls {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.live-badge {
		display: inline-flex;
		align-items: center;
		height: 22px;
		padding: 0 9px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--blue, #60a5fa) 18%, var(--surface));
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 40%, var(--line));
		color: var(--blue, #60a5fa);
		font-size: 0.74rem;
		font-weight: 700;
	}
	.live-badge.is-vote {
		background: color-mix(in srgb, var(--good, #34d399) 14%, var(--surface));
		border-color: color-mix(in srgb, var(--good, #34d399) 35%, var(--line));
		color: var(--good, #34d399);
	}
	.live-badge.small {
		height: 20px;
		font-size: 0.7rem;
		padding: 0 7px;
	}
	.live-status-pill {
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--muted);
	}
	.live-status-pill.is-revealed {
		color: var(--good, #34d399);
	}
	.live-round-prompt {
		margin: 0;
		font-size: 1.05rem;
		font-weight: 650;
		line-height: 1.4;
		text-wrap: balance;
		color: var(--fg);
	}
	.live-present .live-round-prompt {
		font-size: 1.3rem;
	}
	.live-vote-pad,
	.live-input-pad {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.live-vote-choices {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.vote-pill {
		flex: 1 1 110px;
		padding: 9px 14px;
		border-radius: 10px;
		border: 1px solid var(--line-strong);
		background: var(--surface);
		color: var(--fg);
		font: 650 0.92rem/1.2 var(--sans);
		cursor: pointer;
		transition: background-color 0.14s ease, border-color 0.14s ease, transform 0.12s ease;
	}
	.vote-pill:hover:not(:disabled) {
		background: var(--raised);
	}
	.vote-up.selected {
		background: color-mix(in srgb, var(--good, #34d399) 18%, var(--surface));
		border-color: var(--good, #34d399);
		color: var(--good, #34d399);
	}
	.vote-sideways.selected {
		background: color-mix(in srgb, #f59e0b 18%, var(--surface));
		border-color: #f59e0b;
		color: #fbbf24;
	}
	.vote-down.selected {
		background: color-mix(in srgb, var(--accent) 20%, var(--surface));
		border-color: var(--accent);
		color: #f87171;
	}
	.live-vote-note {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.live-vote-note input {
		flex: 1 1 auto;
		min-width: 0;
	}
	.live-input-foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.live-blind-banner {
		padding: 10px 14px;
		border-radius: 8px;
		background: color-mix(in srgb, var(--surface) 75%, transparent);
		border: 1px dashed var(--line-strong);
		color: var(--muted);
		font-size: 0.92rem;
	}
	.vote-tally {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.vote-bar-row {
		display: flex;
		flex-wrap: wrap;
		gap: 12px 18px;
		font-size: 0.94rem;
	}
	.live-present .vote-bar-row {
		font-size: 1.15rem;
	}
	.vote-stat-up strong { color: var(--good, #34d399); }
	.vote-stat-sideways strong { color: #fbbf24; }
	.vote-stat-down strong { color: #f87171; }
	.vote-meter {
		display: flex;
		height: 8px;
		border-radius: 999px;
		overflow: hidden;
		background: var(--surface);
	}
	.meter-up { background: var(--good, #34d399); }
	.meter-sideways { background: #f59e0b; }
	.meter-down { background: var(--accent); }
	.live-entries {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.live-entry {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		padding: 9px 12px;
		border-radius: 9px;
		background: var(--surface);
		border: 1px solid var(--line);
	}
	.live-entry.entry-down {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
	}
	.live-entry.entry-sideways {
		border-color: color-mix(in srgb, #f59e0b 40%, var(--line));
	}
	.entry-icon {
		flex: none;
		font-size: 1rem;
		line-height: 1.4;
	}
	.entry-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		font-size: 0.94rem;
		line-height: 1.45;
	}
	.live-present .entry-copy {
		font-size: 1.05rem;
	}
	.upvote-btn {
		flex: none;
		display: inline-flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		min-width: 36px;
		padding: 4px 6px;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: var(--surface-2);
		color: var(--muted);
		font: 700 0.76rem/1.1 var(--mono);
		cursor: pointer;
	}
	.upvote-btn:hover:not(:disabled),
	.upvote-btn.upvoted {
		border-color: var(--blue, #60a5fa);
		background: color-mix(in srgb, var(--blue, #60a5fa) 18%, var(--surface));
		color: var(--blue, #60a5fa);
	}
	.agree-list {
		margin: 0;
		font-size: 0.88rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.live-history {
		font-size: 0.85rem;
		color: var(--muted);
	}
	.live-history summary {
		cursor: pointer;
		user-select: none;
	}
	.live-history-list {
		list-style: none;
		padding: 0;
		margin: 8px 0 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.live-history-list li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 6px 10px;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: var(--surface-2);
	}
	.live-history-main {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 8px;
		min-width: 0;
		color: var(--fg);
	}
</style>
