<script lang="ts">
	import { formatCountdown, type LiveDecisionBlock, type LiveRoundState, type LiveTimerState, type MeetingLiveSnapshot } from '$lib/agenda-timeboxes';
	import { decidedHowLabel } from '$lib/decisions';

	export type LiveAttendee = {
		id: number;
		name: string;
		status?: string | null;
	};

	export type LiveBlockStore = {
		meetingId: number;
		snap: MeetingLiveSnapshot;
		liveTimer: LiveTimerState | null;
		liveRemainingSec: number;
		inPresent: boolean;
		rosterCount: number;
		attendees: LiveAttendee[];
		actionPeople: { id: number; name: string }[];
		defaultDue: string;
		canCreateAction: boolean;
		onActionCreated?: () => void;
		onStartTimer?: (minutes: number, label: string) => void;
		onPauseTimer?: () => void;
		onResumeTimer?: () => void;
		onAddMinute?: () => void;
		onClearTimer?: () => void;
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

	// Ask answer state (supports editing & updating anytime until host locks the round)
	let askText = $state('');
	let askSaved = $state(false);
	let askHydrated = $state(false);
	let askInputFocused = $state(false);
	$effect(() => {
		if (!round) return;
		if (!askHydrated) {
			askHydrated = true;
			askText = round.myEntry?.body ?? '';
			askSaved = !!round.myEntry;
		} else if (!askInputFocused && askSaved && round.myEntry && round.myEntry.body !== askText) {
			askText = round.myEntry.body;
		}
	});

	// Optional per-block countdown timer for written Ask responses & Decision voting
	let timerMenuOpen = $state(false);
	let timerCustomMin = $state(2);
	const blockTimerLabel = $derived(
		kind === 'ask' ? (round?.prompt || `Ask #${blockId}`).slice(0, 72) : (dec?.title || `Decision #${blockId}`).slice(0, 72)
	);
	const hasLiveTimer = $derived(
		!!(store.liveTimer && (store.liveTimer.durationSec > 0 || !!store.liveTimer.endsAt || store.liveTimer.remainingSec > 0))
	);
	const isThisBlockTimer = $derived(
		hasLiveTimer && !!store.liveTimer?.label && store.liveTimer.label.toLowerCase() === blockTimerLabel.toLowerCase()
	);
	const timerExpired = $derived(
		isThisBlockTimer && store.liveRemainingSec === 0 && !!(store.liveTimer?.expired || store.liveTimer?.running)
	);
	const timerWarning = $derived(
		isThisBlockTimer && store.liveRemainingSec > 0 && store.liveRemainingSec <= 30 && !!store.liveTimer?.running
	);

	function startBlockTimer(mins: number) {
		const m = Math.max(1, Math.min(180, Math.round(mins) || 2));
		timerMenuOpen = false;
		store.onStartTimer?.(m, blockTimerLabel);
	}

	// Decision vote state (reasoning required!)
	let votePick = $state<'agree' | 'tweak' | 'disagree'>('agree');
	let voteReason = $state('');
	let voteSaved = $state(false);
	let voteHydrated = $state(false);
	let voteInputFocused = $state(false);
	$effect(() => {
		if (!dec) return;
		if (!voteHydrated) {
			voteHydrated = true;
			if (dec.myVote) {
				votePick = dec.myVote.vote;
				voteReason = dec.myVote.reason;
				voteSaved = true;
			}
		} else if (!voteInputFocused && voteSaved && dec.myVote) {
			if (dec.myVote.vote !== votePick) votePick = dec.myVote.vote;
			if (dec.myVote.reason !== voteReason) voteReason = dec.myVote.reason;
		}
	});

	// Inline quick Action Item assignment state (turns any answer or decision into a real Hub Task in 1 click!)
	let assignOpen = $state(false);
	let assignTitle = $state('');
	let assignTo = $state<number>(0);
	let assignDue = $state('');
	let assignBusy = $state(false);
	let assignErr = $state('');
	let assignedHere = $state<Array<{ id: number; title: string; assignee_name: string; due_date: string; href: string }>>([]);

	function openAssignForm(prefillTitle: string, preferredMemberId = 0) {
		assignTitle = prefillTitle.trim().slice(0, 200);
		assignTo = preferredMemberId || store.actionPeople[0]?.id || 0;
		assignDue = store.defaultDue || new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
		assignErr = '';
		assignOpen = true;
	}

	async function submitAssignTask(e: SubmitEvent) {
		e.preventDefault();
		if (assignBusy || !assignTitle.trim() || !assignTo || !assignDue) return;
		assignBusy = true;
		assignErr = '';
		try {
			const fd = new FormData();
			fd.append('title', assignTitle.trim());
			fd.append('assignee', String(assignTo));
			fd.append('due', assignDue);
			const res = await fetch(`/meetings/${store.meetingId}/actions`, {
				method: 'POST',
				body: fd,
				headers: { accept: 'application/json' }
			});
			const data = (await res.json().catch(() => null)) as
				| { ok?: boolean; tasks?: Array<{ id: number; title: string; assignee_name: string; due_date: string; href: string }>; error?: string }
				| null;
			if (!res.ok || !data?.ok) {
				assignErr = data?.error || 'Could not assign task.';
				return;
			}
			if (data.tasks?.length) {
				assignedHere = [...assignedHere, ...data.tasks];
			}
			assignOpen = false;
			assignTitle = '';
			store.onActionCreated?.();
		} catch {
			assignErr = 'Network error — try again.';
		} finally {
			assignBusy = false;
		}
	}

	// Real-time attendee submission tracking (shows who submitted vs who we're still waiting on!)
	function shortName(full: string, allList: LiveAttendee[]): string {
		const parts = full.trim().split(/\s+/);
		const first = parts[0] || full;
		const dup = allList.filter((a) => (a.name.trim().split(/\s+/)[0] || '').toLowerCase() === first.toLowerCase()).length > 1;
		return dup && parts.length > 1 ? `${first} ${parts[parts.length - 1][0]}.` : first;
	}

	const submittedIds = $derived.by(() => {
		if (kind === 'ask' && round) {
			return new Set<number>(round.submittedMemberIds ?? round.entries.map((e) => e.memberId));
		}
		if (kind === 'decision' && dec) {
			return new Set<number>(dec.votes.map((v) => v.memberId));
		}
		return new Set<number>();
	});

	const trackedAttendees = $derived.by(() => {
		const all = store.attendees ?? [];
		if (!all.length) return [] as LiveAttendee[];
		const presentOnly = all.filter((a) => a.status === 'present' || a.status === 'late');
		if (presentOnly.length > 0) return presentOnly;
		return all.filter((a) => a.status !== 'absent' && a.status !== 'excused');
	});

	const submittedPeople = $derived(trackedAttendees.filter((a) => submittedIds.has(a.id)));
	const waitingPeople = $derived(trackedAttendees.filter((a) => !submittedIds.has(a.id)));
	const showAttendanceTracker = $derived(
		trackedAttendees.length > 0 &&
			((kind === 'ask' && round && !round.closed) || (kind === 'decision' && dec && dec.status === 'proposed'))
	);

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

{#snippet blockTimerControl()}
	{#if isThisBlockTimer && store.liveTimer}
		<span class="ab-timer-pill" class:is-warn={timerWarning} class:is-expired={timerExpired}>
			<span class="ab-timer-clock">{formatCountdown(store.liveRemainingSec)}</span>
			{#if timerExpired}<span class="ab-timer-up">UP</span>{/if}
			{#if canManage}
				{#if store.liveTimer.running}
					<button type="button" class="ab-tctl" title="Pause" onclick={() => store.onPauseTimer?.()}>⏸</button>
				{:else if store.liveRemainingSec > 0}
					<button type="button" class="ab-tctl" title="Resume" onclick={() => store.onResumeTimer?.()}>▶</button>
				{/if}
				<button type="button" class="ab-tctl" title="Add 1 minute" onclick={() => store.onAddMinute?.()}>+1m</button>
				<button type="button" class="ab-tctl" title="Stop timer" onclick={() => store.onClearTimer?.()}>×</button>
			{/if}
		</span>
	{:else if canManage}
		<button
			type="button"
			class="ab-btn ab-btn-ghost"
			title="Optional countdown timer for written responses"
			onclick={() => (timerMenuOpen = !timerMenuOpen)}
		>⏱ Timer</button>
	{/if}
{/snippet}

{#snippet blockTimerPicker()}
	{#if timerMenuOpen && canManage}
		<form
			class="ab-timer-bar"
			onsubmit={(e) => {
				e.preventDefault();
				startBlockTimer(timerCustomMin);
			}}
		>
			<span class="ab-hint">Timer:</span>
			{#each [1, 2, 3, 5] as mins}
				<button type="button" class="ab-btn" onclick={() => startBlockTimer(mins)}>{mins}m</button>
			{/each}
			<input type="number" min="1" max="180" bind:value={timerCustomMin} aria-label="Minutes" />
			<span class="ab-hint">min</span>
			<button type="submit" class="ab-btn ab-btn-primary">Start</button>
			<button type="button" class="ab-x" onclick={() => (timerMenuOpen = false)} title="Close">×</button>
		</form>
	{/if}
{/snippet}

{#snippet attendanceTracker()}
	{#if showAttendanceTracker}
		<div class="ab-tracker" aria-label="Attendee response progress">
			{#if waitingPeople.length === 0 && submittedPeople.length > 0}
				<span class="ab-all-in">✓ All {submittedPeople.length} attendees responded</span>
			{:else}
				{#if waitingPeople.length > 0}
					<div class="ab-track-row">
						<span class="ab-track-lbl">Waiting ({waitingPeople.length}):</span>
						<span class="ab-chips">
							{#each waitingPeople as p (p.id)}
								<span class="ab-chip ab-chip-wait">{shortName(p.name, trackedAttendees)}</span>
							{/each}
						</span>
					</div>
				{/if}
				{#if submittedPeople.length > 0}
					<div class="ab-track-row">
						<span class="ab-track-lbl ab-lbl-done">Submitted ({submittedPeople.length}):</span>
						<span class="ab-chips">
							{#each submittedPeople as p (p.id)}
								<span class="ab-chip ab-chip-done">✓ {shortName(p.name, trackedAttendees)}</span>
							{/each}
						</span>
					</div>
				{/if}
			{/if}
		</div>
	{/if}
{/snippet}

{#snippet inlineAssignBox()}
	{#if assignOpen && store.canCreateAction}
		<form class="ab-assign-form" onsubmit={submitAssignTask}>
			<input type="text" maxlength="200" required placeholder="Action item…" bind:value={assignTitle} />
			<select bind:value={assignTo} aria-label="Assign to" required>
				{#each store.actionPeople as p (p.id)}
					<option value={p.id}>{p.name}</option>
				{/each}
			</select>
			<input type="date" bind:value={assignDue} aria-label="Due date" required />
			<button type="submit" class="ab-btn ab-btn-good" disabled={assignBusy || !assignTitle.trim() || !assignTo}>
				{assignBusy ? 'Assigning…' : 'Assign'}
			</button>
			<button type="button" class="ab-x" onclick={() => (assignOpen = false)} title="Cancel">×</button>
			{#if assignErr}<span class="ab-err">{assignErr}</span>{/if}
		</form>
	{/if}
	{#if assignedHere.length > 0}
		<div class="ab-assigned-list">
			{#each assignedHere as t (t.id)}
				<a class="ab-assigned-pill" href={t.href} target="_blank" rel="noopener noreferrer">
					✓ Task: <strong>{t.title}</strong> → {t.assignee_name} (due {t.due_date}) ↗
				</a>
			{/each}
		</div>
	{/if}
{/snippet}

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
					{round.revealed ? 'Revealed' : 'Hidden'} · {trackedAttendees.length > 0 ? `${submittedPeople.length}/${trackedAttendees.length}` : round.submittedCount}
				</span>
				<div class="ab-actions">
					{@render blockTimerControl()}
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

			{@render blockTimerPicker()}

			{#if !round.revealed}
				{@render attendanceTracker()}
			{/if}

			{#if err}<p class="ab-err">{err}</p>{/if}

			{#if !round.closed && !inPresent}
				<form class="ab-row-form" onsubmit={submitAsk}>
					<input
						type="text"
						maxlength="600"
						placeholder={round.myEntry ? 'Edit and update your answer anytime…' : 'Write 1 short answer (hidden until revealed)…'}
						bind:value={askText}
						onfocus={() => (askInputFocused = true)}
						onblur={() => (askInputFocused = false)}
						oninput={() => (askSaved = false)}
					/>
					<button
						type="submit"
						class="ab-btn ab-btn-primary"
						disabled={busy || !askText.trim() || (askSaved && askText.trim() === (round.myEntry?.body ?? '').trim())}
					>
						{askSaved && askText.trim() === (round.myEntry?.body ?? '').trim()
							? 'Saved ✓'
							: round.myEntry
								? 'Update'
								: 'Submit'}
					</button>
				</form>
				{#if round.myEntry && askSaved}
					<p class="ab-hint">Your answer is saved — you can edit and click <strong>Update</strong> anytime until this question is locked.</p>
				{/if}
			{:else if !round.revealed && inPresent}
				<p class="ab-hint">Everyone: submit your answer in the Hub before Reveal so we know everyone’s in.</p>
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
								{#if store.canCreateAction}
									<button
										type="button"
										class="ab-mini-assign"
										title="Turn this point into a Hub action item"
										onclick={() => openAssignForm(entry.body, entry.memberId)}
									>+ Task</button>
								{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="ab-hint">No answers yet.</p>
				{/if}
				{@render inlineAssignBox()}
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
					{@render blockTimerControl()}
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

			{@render blockTimerPicker()}

			{#if dec.status === 'proposed'}
				{@render attendanceTracker()}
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
							onfocus={() => (voteInputFocused = true)}
							onblur={() => (voteInputFocused = false)}
							oninput={() => (voteSaved = false)}
						/>
						<button type="submit" class="ab-btn ab-btn-primary" disabled={busy || !voteReason.trim()}>
							{voteSaved ? 'Saved ✓' : dec.myVote ? 'Update vote' : 'Vote'}
						</button>
					</div>
				</form>
			{:else if dec.status === 'proposed' && inPresent}
				<p class="ab-hint">Everyone: record your vote and reasoning in the Hub before confirming.</p>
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

			<div class="ab-foot">
				<span class="ab-hint">
					{#if dec.status === 'proposed'}
						{#if dec.stats.hasMajority}
							Majority reached ({dec.stats.agree}/{dec.stats.total})
						{:else}
							Needs &gt;50% 👍 Agree to confirm ({dec.stats.agree}/{dec.stats.total})
						{/if}
					{:else if dec.decidedHow}
						{decidedHowLabel(dec.decidedHow)}{dec.ownerName ? ` · Owner: ${dec.ownerName}` : ''}
					{/if}
				</span>
				<div class="ab-actions">
					{#if store.canCreateAction}
						<button
							type="button"
							class="ab-btn"
							onclick={() => openAssignForm(dec.title)}
						>+ Assign task</button>
					{/if}
					{#if dec.status === 'proposed'}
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
					{/if}
				</div>
			</div>

			{@render inlineAssignBox()}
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
		flex-wrap: wrap;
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

	/* Live attendee submission tracker */
	.ab-tracker {
		display: flex;
		flex-direction: column;
		gap: 5px;
		padding: 7px 10px;
		border-radius: 8px;
		background: color-mix(in srgb, var(--surface) 75%, var(--bg));
		border: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
		font-size: 0.76rem;
	}
	.ab-all-in {
		color: var(--good, #34d399);
		font-weight: 650;
	}
	.ab-track-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 5px;
	}
	.ab-track-lbl {
		font-weight: 650;
		color: var(--muted);
		flex: none;
	}
	.ab-lbl-done {
		color: var(--good, #34d399);
	}
	.ab-chips {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.ab-chip {
		display: inline-flex;
		align-items: center;
		padding: 1px 7px;
		border-radius: 999px;
		font-size: 0.73rem;
		font-weight: 500;
	}
	.ab-chip-wait {
		background: var(--surface-2);
		border: 1px solid var(--line);
		color: var(--muted);
	}
	.ab-chip-done {
		background: color-mix(in srgb, var(--good, #34d399) 14%, var(--surface));
		border: 1px solid color-mix(in srgb, var(--good, #34d399) 35%, var(--line));
		color: var(--good, #34d399);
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
	.ab-btn-ghost {
		background: transparent;
		border-color: var(--line);
		color: var(--muted);
	}
	.ab-btn-ghost:hover:not(:disabled) {
		color: var(--fg);
		border-color: var(--line-strong);
	}
	.ab-timer-pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 26px;
		padding: 0 7px 0 9px;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 55%, var(--line));
		background: color-mix(in srgb, var(--blue, #60a5fa) 14%, var(--surface));
		color: var(--fg);
	}
	.ab-timer-pill.is-warn {
		border-color: color-mix(in srgb, #f59e0b 65%, var(--line));
		background: color-mix(in srgb, #f59e0b 16%, var(--surface));
	}
	.ab-timer-pill.is-expired {
		border-color: color-mix(in srgb, var(--accent) 75%, var(--line));
		background: color-mix(in srgb, var(--accent) 20%, var(--surface));
	}
	.ab-timer-clock {
		font: 750 0.8rem/1 var(--mono);
		font-variant-numeric: tabular-nums;
	}
	.ab-timer-pill.is-warn .ab-timer-clock { color: #fbbf24; }
	.ab-timer-pill.is-expired .ab-timer-clock { color: #fda4af; }
	.ab-timer-up {
		font: 800 0.64rem/1 var(--sans);
		color: #fda4af;
	}
	.ab-tctl {
		border: 0;
		background: color-mix(in srgb, var(--fg) 10%, transparent);
		color: var(--fg);
		font: 600 0.7rem/1 var(--sans);
		height: 19px;
		padding: 0 5px;
		border-radius: 999px;
		cursor: pointer;
	}
	.ab-tctl:hover {
		background: color-mix(in srgb, var(--fg) 20%, transparent);
	}
	.ab-timer-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 5px;
		padding: 6px 8px;
		border-radius: 8px;
		background: var(--surface);
		border: 1px solid var(--line);
	}
	.ab-timer-bar input {
		width: 52px;
		height: 28px;
		padding: 0 6px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: var(--bg);
		color: var(--fg);
		font: 600 0.8rem/1 var(--mono);
	}
	.ab-mini-assign {
		flex: none;
		margin-left: auto;
		height: 24px;
		padding: 0 8px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: transparent;
		color: var(--muted);
		font: 600 0.72rem/1 var(--sans);
		cursor: pointer;
		white-space: nowrap;
	}
	.ab-mini-assign:hover {
		border-color: var(--good, #34d399);
		color: var(--good, #34d399);
		background: color-mix(in srgb, var(--good, #34d399) 12%, var(--surface));
	}
	.ab-assign-form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		padding: 8px 10px;
		border-radius: 8px;
		border: 1px solid color-mix(in srgb, var(--good, #34d399) 40%, var(--line));
		background: color-mix(in srgb, var(--good, #34d399) 6%, var(--surface));
	}
	.ab-assign-form input[type='text'] {
		flex: 1 1 180px;
		min-width: 0;
		height: 30px;
		padding: 0 8px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: var(--bg);
		color: var(--fg);
		font: 400 0.84rem/1.2 var(--sans);
	}
	.ab-assign-form select,
	.ab-assign-form input[type='date'] {
		height: 30px;
		padding: 0 7px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: var(--bg);
		color: var(--fg);
		font: 500 0.8rem/1.2 var(--sans);
	}
	.ab-assigned-list {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.ab-assigned-pill {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		padding: 4px 9px;
		border-radius: 7px;
		background: color-mix(in srgb, var(--good, #34d399) 12%, var(--surface));
		border: 1px solid color-mix(in srgb, var(--good, #34d399) 35%, var(--line));
		color: var(--good, #34d399);
		font-size: 0.78rem;
		text-decoration: none;
	}
	.ab-assigned-pill:hover {
		text-decoration: underline;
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
		flex: 1 1 auto;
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
