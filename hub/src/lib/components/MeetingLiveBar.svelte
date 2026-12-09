<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import {
		formatCountdown,
		roundToNoteHtml,
		type AgendaTimebox,
		type LiveRoundState,
		type LiveTimerState,
		type LiveVoteChoice,
		type MeetingLiveSnapshot
	} from '$lib/agenda-timeboxes';

	let {
		meetingId,
		initialState,
		timeboxes = [],
		rosterCount = 0,
		inPresent = false,
		activeTimerVisibleInAgenda = false,
		onInsertNotes,
		onLiveStateChange
	}: {
		meetingId: number;
		initialState: MeetingLiveSnapshot;
		timeboxes?: AgendaTimebox[];
		rosterCount?: number;
		inPresent?: boolean;
		/** True when the agenda item matching the active timer is currently visible on screen. */
		activeTimerVisibleInAgenda?: boolean;
		onInsertNotes?: (html: string) => void;
		onLiveStateChange?: (state: {
			snap: MeetingLiveSnapshot;
			timer: LiveTimerState;
			remainingSec: number;
			canManage: boolean;
			hasRound: boolean;
			recentCount: number;
		}) => void;
	} = $props();

	let snap = $state<MeetingLiveSnapshot>({
		serverNow: '',
		canManage: false,
		timer: { label: '', durationSec: 0, endsAt: '', remainingSec: 0, running: false, expired: false },
		activeRound: null,
		recentRounds: []
	});
	// Clock skew offset (serverMs - localMs) so countdowns match across projector, laptops, and phones.
	let clockOffsetMs = $state(0);
	let nowMs = $state(Date.now());
	let busy = $state(false);
	let errMsg = $state('');

	// Optional launcher modal/dock state (0px height when closed).
	let panel = $state<'none' | 'timer' | 'round' | 'history'>('none');
	let dockMinimized = $state(false);
	let customMinutes = $state(5);
	let timerLabelDraft = $state('');
	let roundKind = $state<'input' | 'vote'>('vote');
	let roundPrompt = $state('');
	let roundTimerMin = $state<number>(0);

	// Attendee submission state for the active round.
	let myVote = $state<LiveVoteChoice>('');
	let myBody = $state('');
	let voteReasonInput = $state<HTMLInputElement | null>(null);
	let lastSyncedRoundId = $state(0);
	let submitting = $state(false);
	let savedFlash = $state(false);
	let insertedRoundId = $state(0);
	let promotedDecision = $state<{ roundId: number; id: number; status: string } | null>(null);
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
			dockMinimized = false;
		} else if (r.id !== lastSyncedRoundId) {
			lastSyncedRoundId = r.id;
			myVote = r.myEntry?.vote ?? '';
			myBody = r.myEntry?.body ?? '';
			savedFlash = !!r.myEntry;
			dockMinimized = false;
		}
	}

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

	// Push live state up to MeetingAgenda + AgendaDocEditor (single polling loop, zero duplicate requests).
	$effect(() => {
		onLiveStateChange?.({
			snap,
			timer,
			remainingSec: liveRemainingSec,
			canManage,
			hasRound: !!round,
			recentCount: snap.recentRounds.length
		});
	});

	// Soft two-tone chime once when timer hits 00:00 (only on host/lead or Presentation screen).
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

	export async function postAction(payload: Record<string, unknown>): Promise<boolean> {
		return postLive(payload);
	}

	export async function createEmbeddedBlock(
		payload: Record<string, unknown>
	): Promise<number | null> {
		busy = true;
		errMsg = '';
		try {
			const res = await fetch(`/meetings/${meetingId}/live`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify(payload)
			});
			const data = (await res.json().catch(() => null)) as
				| (MeetingLiveSnapshot & { createdId?: number; error?: string })
				| null;
			if (!res.ok) {
				errMsg = data?.error || 'Could not create block.';
				return null;
			}
			if (data) applySnapshot(data);
			return typeof data?.createdId === 'number' && data.createdId > 0 ? data.createdId : null;
		} catch {
			errMsg = 'Network error — try again.';
			return null;
		} finally {
			busy = false;
		}
	}

	// Imperative controls called by inline per-agenda-item buttons, header triggers, and SlashMenu.
	export async function startTimer(minutes: number, label = '') {
		const ok = await postLive({ action: 'timer_start', durationSec: minutes * 60, label });
		if (ok) panel = 'none';
	}
	export function pauseTimer() {
		void postLive({ action: 'timer_pause' });
	}
	export function resumeTimer() {
		void postLive({ action: 'timer_resume' });
	}
	export function addMinute() {
		void postLive({ action: 'timer_add', deltaSec: 60 });
	}
	export function clearTimer() {
		void postLive({ action: 'timer_clear' });
	}
	export function openRoundLauncher(kind: 'input' | 'vote' = 'vote', prefillPrompt = '', suggestedTimerMin = 0) {
		roundKind = kind;
		roundPrompt = prefillPrompt.trim().slice(0, 240);
		roundTimerMin = suggestedTimerMin || (kind === 'input' ? 2 : 0);
		panel = 'round';
		dockMinimized = false;
	}
	export function openTimerLauncher(prefillLabel = '', minutes = 5) {
		timerLabelDraft = prefillLabel.trim().slice(0, 120);
		customMinutes = minutes;
		panel = 'timer';
	}
	export function toggleHistory() {
		panel = panel === 'history' ? 'none' : 'history';
	}

	async function handleStartRound(e: SubmitEvent) {
		e.preventDefault();
		if (!roundPrompt.trim()) {
			errMsg = 'Type a short question or proposal first.';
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
		if (round.kind === 'vote') {
			if (!myVote) {
				errMsg = 'Pick Support, Refine, or Oppose first.';
				return;
			}
			if (!myBody.trim()) {
				errMsg = 'Write a short reason for your vote before submitting.';
				voteReasonInput?.focus({ preventScroll: true });
				return;
			}
		}
		if (round.kind === 'input' && !myBody.trim()) {
			errMsg = 'Write a short answer first.';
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
		errMsg = '';
		voteReasonInput?.focus({ preventScroll: true });
	}

	async function promoteActiveRoundToDecision(r: LiveRoundState) {
		busy = true;
		errMsg = '';
		try {
			const res = await fetch(`/meetings/${meetingId}/live`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ action: 'round_promote_decision', roundId: r.id })
			});
			const data = (await res.json().catch(() => null)) as
				| (MeetingLiveSnapshot & { promotedDecision?: { id: number; status: string }; error?: string })
				| null;
			if (!res.ok) {
				errMsg = data?.error || 'Could not save decision.';
				return;
			}
			if (data) {
				applySnapshot(data);
				if (data.promotedDecision) {
					promotedDecision = { roundId: r.id, id: data.promotedDecision.id, status: data.promotedDecision.status };
				}
			}
		} catch {
			errMsg = 'Network error — try again.';
		} finally {
			busy = false;
		}
	}

	function insertActiveRoundIntoNotes(r: LiveRoundState) {
		if (!onInsertNotes) return;
		onInsertNotes(roundToNoteHtml(r));
		insertedRoundId = r.id;
	}

	let tickTimer: ReturnType<typeof setInterval> | null = null;
	let pollTimer: ReturnType<typeof setTimeout> | null = null;

	onMount(() => {
		tickTimer = setInterval(() => {
			nowMs = Date.now();
		}, 500);
		const schedulePoll = () => {
			const hasEmbedded =
				Object.keys(snap.roundsById ?? {}).length > 0 || Object.keys(snap.decisionsById ?? {}).length > 0;
			const ms = hasTimer || round || hasEmbedded || inPresent ? 2000 : 3000;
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

	// Never show a duplicate floating bottom dock when the round is already embedded inside the agenda, or once revealed & timer is up!
	const roundIsEmbedded = $derived(
		!!round && (snap.agenda ?? '').includes(`data-hub-block="ask" data-id="${round.id}"`)
	);
	const showDock = $derived(
		(!!round && !roundIsEmbedded && !(round.revealed && timerExpired)) || (canManage && panel !== 'none')
	);
	const showFloatingCornerTimer = $derived(hasTimer && !activeTimerVisibleInAgenda && !showDock);
</script>

<!-- Floating bottom-right timer pill ONLY when a timer is active AND scrolled away from its agenda item -->
{#if showFloatingCornerTimer}
	<div class="float-timer-corner" class:is-warn={timerWarning} class:is-expired={timerExpired}>
		<div class="float-timer-main">
			<span class="float-clock">{formatCountdown(liveRemainingSec)}</span>
			{#if timerExpired}
				<span class="float-expired-tag">TIME’S UP</span>
			{:else if timer.label}
				<span class="float-label">{timer.label}</span>
			{/if}
		</div>
		{#if canManage}
			<div class="float-btns">
				{#if timer.running}
					<button type="button" class="live-mini-btn" disabled={busy} onclick={pauseTimer} title="Pause">⏸</button>
				{:else if liveRemainingSec > 0}
					<button type="button" class="live-mini-btn" disabled={busy} onclick={resumeTimer} title="Resume">▶</button>
				{/if}
				<button type="button" class="live-mini-btn" disabled={busy} onclick={addMinute} title="Add 1 minute">+1m</button>
				<button type="button" class="live-mini-btn" disabled={busy} onclick={clearTimer} aria-label="Stop timer">×</button>
			</div>
		{/if}
		{#if timer.durationSec > 0}
			<div class="float-bar" aria-hidden="true"><span style="width: {timerPct}%;"></span></div>
		{/if}
	</div>
{/if}

<!-- Bottom Live Room Dock (pops up in view for BOTH host and attendees — never lost at top of page) -->
{#if showDock}
	<div class="live-dock-wrap" class:is-present={inPresent} class:is-minimized={dockMinimized}>
		<div class="live-dock">
			{#if errMsg}
				<p class="live-err" role="alert">{errMsg}</p>
			{/if}

			<!-- Host Launcher: Quick Vote or Collect Answers -->
			{#if canManage && panel === 'round'}
				<form class="dock-form" onsubmit={handleStartRound}>
					<div class="dock-head">
						<strong>Ask the room (pops up live on everyone’s screen)</strong>
						<button type="button" class="live-mini-btn" onclick={() => (panel = 'none')}>Close</button>
					</div>
					<div class="dock-mode-grid" role="group" aria-label="Activity type">
						<button type="button" class="dock-mode-card" class:active={roundKind === 'vote'} onclick={() => (roundKind = 'vote')}>
							<span class="dock-mode-title">Quick Vote</span>
							<span class="dock-mode-desc">Everyone privately picks Support, Refine, or Oppose. Reveal shows objections and refinements first.</span>
						</button>
						<button type="button" class="dock-mode-card" class:active={roundKind === 'input'} onclick={() => (roundKind = 'input')}>
							<span class="dock-mode-title">Collect Answers</span>
							<span class="dock-mode-desc">Everyone privately writes 1 short idea or blocker. Reveal lets everyone upvote top points.</span>
						</button>
					</div>
					<input
						type="text"
						placeholder={roundKind === 'vote'
							? 'What proposal are we voting on? (e.g. "Post each team’s weekly goal every Sunday?")'
							: 'What question should everyone answer? (e.g. "Top blocker for contributing to Hive PRs?")'}
						maxlength="240"
						bind:value={roundPrompt}
						required
					/>
					{#if timeboxes.length > 0 && !roundPrompt.trim()}
						<div class="live-prefill-row">
							<span class="hint">From agenda:</span>
							{#each timeboxes.slice(0, 5) as tb (tb.id)}
								<button type="button" class="live-prefill-chip" onclick={() => (roundPrompt = tb.label)}>{tb.label}</button>
							{/each}
						</div>
					{/if}
					<div class="dock-foot">
						<div class="live-timer-opt" role="group" aria-label="Optional timer">
							<span class="hint">Optional timer:</span>
							{#each [0, 2, 3, 5] as m}
								<button
									type="button"
									class="live-mini-btn"
									class:active={roundTimerMin === m}
									onclick={() => (roundTimerMin = m)}
								>{m === 0 ? 'None' : `${m}m`}</button>
							{/each}
						</div>
						<div class="dock-actions">
							<button type="button" class="btn small ghost" onclick={() => (panel = 'none')}>Cancel</button>
							<button type="submit" class="btn small primary" disabled={busy}>
								{roundKind === 'vote' ? 'Send Quick Vote to room' : 'Ask room for answers'}
							</button>
						</div>
					</div>
				</form>

			<!-- Slash-command custom timer launcher -->
			{:else if canManage && panel === 'timer'}
				<form
					class="dock-form"
					onsubmit={(e) => {
						e.preventDefault();
						startTimer(Math.max(1, Math.min(180, Number(customMinutes) || 5)), timerLabelDraft);
					}}
				>
					<div class="dock-head">
						<strong>Start optional countdown timer</strong>
						<button type="button" class="live-mini-btn" onclick={() => (panel = 'none')}>Close</button>
					</div>
					<div class="live-presets">
						{#each [2, 3, 5, 10, 15] as mins}
							<button type="button" class="btn small" disabled={busy} onclick={() => startTimer(mins, timerLabelDraft)}>{mins}m</button>
						{/each}
					</div>
					<div class="live-custom-timer">
						<input type="text" placeholder="Optional topic label…" maxlength="120" bind:value={timerLabelDraft} />
						<input type="number" min="1" max="180" class="live-min-input" aria-label="Minutes" bind:value={customMinutes} />
						<span class="hint">min</span>
						<button type="submit" class="btn small primary" disabled={busy}>Start</button>
					</div>
				</form>

			<!-- Earlier rounds drawer -->
			{:else if canManage && panel === 'history'}
				<div class="dock-form">
					<div class="dock-head">
						<strong>Earlier rounds ({snap.recentRounds.length})</strong>
						<button type="button" class="live-mini-btn" onclick={() => (panel = 'none')}>Close</button>
					</div>
					{#if snap.recentRounds.length === 0}
						<p class="hint" style="margin: 0;">No earlier votes or answers in this meeting yet.</p>
					{:else}
						<ul class="live-history-list">
							{#each snap.recentRounds as hr (hr.id)}
								<li>
									<span class="live-history-main">
										<span class="live-badge small" class:is-vote={hr.kind === 'vote'}>{hr.kind === 'vote' ? 'Quick Vote' : 'Answers'}</span>
										<span>{hr.prompt}</span>
										{#if hr.counts}
											<span class="hint">{hr.counts.up} Support · {hr.counts.sideways} Refine · {hr.counts.down} Oppose</span>
										{:else}
											<span class="hint">{hr.submittedCount} answers</span>
										{/if}
									</span>
									<button
										type="button"
										class="live-mini-btn"
										disabled={busy}
										onclick={async () => {
											const ok = await postLive({ action: 'round_reopen', roundId: hr.id });
											if (ok) panel = 'none';
										}}
									>Reopen</button>
								</li>
							{/each}
						</ul>
					{/if}
				</div>

			<!-- Active Live Round (Quick Vote or Collect Answers) -->
			{:else if round}
				<section class="dock-round" aria-label={round.kind === 'vote' ? 'Live Quick Vote' : 'Live Collect Answers'}>
					<header class="live-round-head">
						<div class="live-round-title-group">
							<span class="live-badge" class:is-vote={round.kind === 'vote'}>
								{round.kind === 'vote' ? 'Quick Vote' : 'Collect Answers'}
							</span>
							<span class="live-status-pill" class:is-revealed={round.revealed}>
								{#if round.revealed}
									Revealed · {round.submittedCount}{rosterCount > 0 ? `/${rosterCount}` : ''}
								{:else}
									Hidden · {round.submittedCount}{rosterCount > 0 ? `/${rosterCount}` : ''} {round.kind === 'vote' ? 'voted' : 'answered'}
								{/if}
							</span>
							{#if hasTimer}
								<span class="dock-inline-clock" class:is-warn={timerWarning} class:is-expired={timerExpired}>
									{timerExpired ? "00:00 TIME'S UP" : formatCountdown(liveRemainingSec)}
								</span>
							{/if}
						</div>
						<div class="live-round-controls">
							{#if canManage}
								{#if !round.revealed}
									<button
										type="button"
										class="btn small primary"
										disabled={busy}
										onclick={() => postLive({ action: 'round_reveal', roundId: round.id })}
									>Reveal all</button>
								{:else}
									{#if round.kind === 'vote'}
										{#if promotedDecision && promotedDecision.roundId === round.id}
											<a class="btn small primary" href="/decisions/{promotedDecision.id}" target="_blank" rel="noopener noreferrer">
												Decision #{promotedDecision.id} ({promotedDecision.status}) ↗
											</a>
										{:else}
											<button
												type="button"
												class="btn small primary"
												disabled={busy}
												onclick={() => promoteActiveRoundToDecision(round)}
												title="Record every person’s vote & reason as an official Decision (activates automatically if majority passed)"
											>Save as Decision</button>
										{/if}
									{/if}
									{#if onInsertNotes}
										<button
											type="button"
											class="btn small"
											onclick={() => insertActiveRoundIntoNotes(round)}
										>{insertedRoundId === round.id ? 'Saved to notes ✓' : 'Save to notes'}</button>
									{/if}
								{/if}
								<button
									type="button"
									class="btn small ghost"
									disabled={busy}
									onclick={() => postLive({ action: 'round_close', roundId: round.id })}
								>Done</button>
							{/if}
							<button
								type="button"
								class="live-mini-btn"
								title={dockMinimized ? 'Expand' : 'Minimize'}
								onclick={() => (dockMinimized = !dockMinimized)}
							>{dockMinimized ? '▲' : '▾'}</button>
						</div>
					</header>

					<p class="live-round-prompt">{round.prompt}</p>

					{#if !dockMinimized}
						<!-- Attendee Response Pad (shown on phones/laptops; hidden in Presentation mode so projector stays private) -->
						{#if !round.closed}
							{#if round.kind === 'vote'}
								<div class="live-vote-pad">
									<div class="live-vote-choices" role="group" aria-label="Your vote">
										<button
											type="button"
											class="vote-pill vote-up"
											class:selected={myVote === 'up'}
											disabled={submitting}
											onclick={() => pickVote('up')}
										>Support</button>
										<button
											type="button"
											class="vote-pill vote-sideways"
											class:selected={myVote === 'sideways'}
											disabled={submitting}
											onclick={() => pickVote('sideways')}
										>Refine</button>
										<button
											type="button"
											class="vote-pill vote-down"
											class:selected={myVote === 'down'}
											disabled={submitting}
											onclick={() => pickVote('down')}
										>Oppose</button>
									</div>
									<form class="live-vote-note" onsubmit={submitEntry}>
										<input
											bind:this={voteReasonInput}
											type="text"
											maxlength="400"
											required
											placeholder={myVote === 'sideways'
												? 'Required: what detail, nuance, or condition should be added?'
												: myVote === 'down'
													? 'Required: what is your objection or alternative?'
													: 'Required: briefly explain your reasoning…'}
											bind:value={myBody}
											oninput={() => (savedFlash = false)}
										/>
										<button type="submit" class="btn small primary" disabled={submitting || !myVote || !myBody.trim()}>
											{savedFlash ? 'Saved ✓' : 'Submit vote'}
										</button>
									</form>
								</div>
							{:else}
								<form class="live-input-pad" onsubmit={submitEntry}>
									<textarea
										rows="2"
										maxlength="1000"
										placeholder="Type your 1-sentence answer here (stays hidden from others until revealed)…"
										bind:value={myBody}
										oninput={() => (savedFlash = false)}
									></textarea>
									<div class="live-input-foot">
										<span class="hint">{savedFlash ? '✓ Sent (hidden until revealed — you can still edit).' : 'Hidden until host clicks Reveal.'}</span>
										<button type="submit" class="btn small primary" disabled={submitting || !myBody.trim()}>
											{savedFlash ? 'Update' : 'Send answer'}
										</button>
									</div>
								</form>
							{/if}
						{/if}

						<!-- Projector / Presentation waiting hint before reveal -->
						{#if !round.revealed && inPresent}
							<div class="live-blind-banner">
								{#if round.kind === 'vote'}
									Everyone: open this meeting page on your phone or laptop, pick <strong>Support</strong>, <strong>Refine</strong>, or <strong>Oppose</strong>, and write a brief reason. Votes stay hidden until <strong>Reveal all</strong>.
								{:else}
									Everyone: open this meeting page on your phone or laptop and type 1 short answer. Answers stay hidden until <strong>Reveal all</strong>, then everyone can upvote top points.
								{/if}
							</div>
						{/if}

						<!-- Revealed Results -->
						{#if round.revealed}
							<div class="dock-results-scroll">
								{#if round.kind === 'vote'}
									{@const counts = round.counts ?? { up: 0, sideways: 0, down: 0 }}
									{@const totalVotes = counts.up + counts.sideways + counts.down}
									<div class="vote-tally">
										<div class="vote-bar-row">
											<span class="vote-stat vote-stat-up">Support <strong>{counts.up}</strong></span>
											<span class="vote-stat vote-stat-sideways">Refine <strong>{counts.sideways}</strong></span>
											<span class="vote-stat vote-stat-down">Oppose <strong>{counts.down}</strong></span>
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
														<span class="entry-tag" class:tag-down={e.vote === 'down'} class:tag-mid={e.vote === 'sideways'}>{e.vote === 'down' ? 'Oppose' : 'Refine'}</span>
														<div class="entry-copy">
															<strong>{e.name}</strong>
															{#if e.body.trim()}<span>{e.body}</span>{:else}<span class="hint">{e.vote === 'down' ? 'Opposed' : 'Suggested refinement'}</span>{/if}
														</div>
													</li>
												{/each}
											</ul>
										{/if}
										{#if agrees.length > 0}
											<p class="agree-list">
												<strong>Support ({agrees.length}):</strong>
												{#each agrees as e, i (e.id)}{#if i > 0}{', '}{/if}{e.name}{#if e.body.trim()}{' '}({e.body.trim()}){/if}{/each}
											</p>
										{/if}
									{:else}
										<p class="hint" style="margin: 0;">No votes submitted yet.</p>
									{/if}
								{:else}
									{#if round.entries.length > 0}
										<p class="hint" style="margin: 0;">Tap ▲ on the points you want to discuss first — highest-voted rise to the top.</p>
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
										<p class="hint" style="margin: 0;">No answers submitted yet.</p>
									{/if}
								{/if}
							</div>
						{/if}
					{/if}
				</section>
			{/if}
		</div>
	</div>
{/if}

<style>
	/* Compact floating bottom-right corner timer (ONLY shown when ticking agenda item is scrolled out of view) */
	.float-timer-corner {
		position: fixed;
		right: 20px;
		bottom: 20px;
		z-index: 260;
		overflow: hidden;
		display: inline-flex;
		align-items: center;
		gap: 10px;
		max-width: min(380px, calc(100vw - 32px));
		padding: 8px 12px 10px;
		border-radius: 12px;
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 55%, var(--line));
		background: color-mix(in srgb, var(--surface) 95%, var(--bg));
		box-shadow: 0 14px 36px -10px rgb(0 0 0 / 0.78);
		-webkit-backdrop-filter: blur(12px);
		backdrop-filter: blur(12px);
	}
	.float-timer-corner.is-warn {
		border-color: color-mix(in srgb, #f59e0b 65%, var(--line));
		background: color-mix(in srgb, #f59e0b 14%, var(--surface));
	}
	.float-timer-corner.is-expired {
		border-color: color-mix(in srgb, var(--accent) 75%, var(--line));
		background: color-mix(in srgb, var(--accent) 18%, var(--surface));
	}
	.float-timer-main {
		display: inline-flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
	}
	.float-clock {
		font: 750 1.05rem/1 var(--mono);
		font-variant-numeric: tabular-nums;
		color: var(--fg);
	}
	.float-timer-corner.is-warn .float-clock {
		color: #fbbf24;
	}
	.float-timer-corner.is-expired .float-clock {
		color: #fda4af;
	}
	.float-label {
		font-size: 0.82rem;
		color: var(--muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.float-expired-tag {
		font: 800 0.72rem/1 var(--sans);
		letter-spacing: 0.06em;
		color: #fda4af;
	}
	.float-btns {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex: none;
	}
	.float-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 3px;
		background: color-mix(in srgb, var(--fg) 10%, transparent);
	}
	.float-bar span {
		display: block;
		height: 100%;
		background: var(--blue, #60a5fa);
		transition: width 0.45s linear;
	}
	.float-timer-corner.is-warn .float-bar span {
		background: #f59e0b;
	}
	.float-timer-corner.is-expired .float-bar span {
		background: var(--accent);
	}

	/* Live Bottom Room Dock */
	.live-dock-wrap {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 270;
		padding: 0 16px 14px;
		pointer-events: none;
		display: flex;
		justify-content: center;
	}
	.live-dock {
		pointer-events: auto;
		width: min(820px, 100%);
		padding: 14px 18px;
		border-radius: 14px;
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 42%, var(--line-strong));
		background: color-mix(in srgb, var(--surface) 96%, var(--bg));
		box-shadow: 0 20px 54px -14px rgb(0 0 0 / 0.85);
		-webkit-backdrop-filter: blur(14px);
		backdrop-filter: blur(14px);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.live-dock-wrap.is-present .live-dock {
		width: min(980px, 100%);
		padding: 16px 22px;
	}
	.dock-form,
	.dock-round {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.dock-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}
	.dock-mode-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
	}
	@media (max-width: 600px) {
		.dock-mode-grid {
			grid-template-columns: 1fr;
		}
	}
	.dock-mode-card {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 3px;
		padding: 10px 12px;
		border-radius: 10px;
		border: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 70%, var(--bg));
		color: var(--fg);
		text-align: left;
		cursor: pointer;
		transition: border-color 0.14s ease, background-color 0.14s ease;
	}
	.dock-mode-card:hover {
		border-color: var(--line-strong);
		background: var(--raised);
	}
	.dock-mode-card.active {
		border-color: var(--blue, #60a5fa);
		background: color-mix(in srgb, var(--blue, #60a5fa) 14%, var(--surface));
	}
	.dock-mode-title {
		font: 700 0.88rem/1.2 var(--sans);
	}
	.dock-mode-desc {
		font: 400 0.77rem/1.35 var(--sans);
		color: var(--muted);
		text-wrap: balance;
	}
	.dock-foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
	}
	.dock-actions {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.dock-results-scroll {
		display: flex;
		flex-direction: column;
		gap: 10px;
		max-height: min(44vh, 360px);
		overflow-y: auto;
		padding-right: 2px;
	}
	.dock-inline-clock {
		font: 750 0.84rem/1 var(--mono);
		font-variant-numeric: tabular-nums;
		padding: 3px 8px;
		border-radius: 999px;
		background: var(--surface-2);
		border: 1px solid var(--line);
		color: var(--fg);
	}
	.dock-inline-clock.is-warn {
		color: #fbbf24;
		border-color: color-mix(in srgb, #f59e0b 55%, var(--line));
	}
	.dock-inline-clock.is-expired {
		color: #fda4af;
		border-color: color-mix(in srgb, var(--accent) 65%, var(--line));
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
		background: var(--surface-2);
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
	.live-err {
		margin: 0;
		font-size: 0.85rem;
		color: #f87171;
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
		height: 23px;
		padding: 0 9px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--blue, #60a5fa) 18%, var(--surface));
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 40%, var(--line));
		color: var(--blue, #60a5fa);
		font-size: 0.75rem;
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
	.live-dock-wrap.is-present .live-round-prompt {
		font-size: 1.25rem;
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
		padding: 10px 14px;
		border-radius: 10px;
		border: 1px solid var(--line-strong);
		background: var(--surface-2);
		color: var(--fg);
		font: 650 0.92rem/1.2 var(--sans);
		cursor: pointer;
		transition: background-color 0.14s ease, border-color 0.14s ease;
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
		border-radius: 9px;
		background: color-mix(in srgb, var(--surface-2) 75%, transparent);
		border: 1px dashed var(--line-strong);
		color: var(--muted);
		font-size: 0.92rem;
		line-height: 1.45;
		text-wrap: balance;
	}
	.live-blind-banner strong {
		color: var(--fg);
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
		font-size: 0.96rem;
	}
	.live-dock-wrap.is-present .vote-bar-row {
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
		background: var(--surface-2);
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
		background: var(--surface-2);
		border: 1px solid var(--line);
	}
	.live-entry.entry-down {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
	}
	.live-entry.entry-sideways {
		border-color: color-mix(in srgb, #f59e0b 40%, var(--line));
	}
	.entry-tag {
		flex: none;
		padding: 1px 7px;
		border-radius: 999px;
		font: 650 0.72rem/1.4 var(--sans);
		border: 1px solid var(--line);
		margin-top: 2px;
	}
	.entry-tag.tag-mid {
		background: color-mix(in srgb, #f59e0b 14%, var(--surface));
		border-color: color-mix(in srgb, #f59e0b 38%, var(--line));
		color: #fbbf24;
	}
	.entry-tag.tag-down {
		background: color-mix(in srgb, var(--accent) 16%, var(--surface));
		border-color: color-mix(in srgb, var(--accent) 42%, var(--line));
		color: #f87171;
	}
	.entry-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		font-size: 0.94rem;
		line-height: 1.45;
	}
	.live-dock-wrap.is-present .entry-copy {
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
		background: var(--surface);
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
	.live-history-list {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
		max-height: 240px;
		overflow-y: auto;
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
