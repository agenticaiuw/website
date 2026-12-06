<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { extractAgendaTimeboxes, formatCountdown, type LiveTimerState, type MeetingLiveSnapshot } from '$lib/agenda-timeboxes';
	import { extractEmbeddedBlocks, isRichHtml, sanitizeDocHtml, toEditorHtml } from '$lib/doc-html';
	import type { Content, Revision } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';
	import AgendaDocEditor from './AgendaDocEditor.svelte';
	import type { LiveBlockStore } from './InlineAgendaBlock.svelte';
	import MeetingLiveBar from './MeetingLiveBar.svelte';

	let {
		m,
		content,
		revisions = [],
		updates = [],
		started = false,
		ended = false,
		zone = 'America/Chicago',
		viewerId = 0,
		canEditUpdates = false,
		mayWriteUpdate = false,
		requestsUpdates = false,
		roster = [],
		actionPeople = [],
		defaultDue = '',
		liveState,
		presenting = $bindable(false),
		presentSize = 1.3,
		children
	}: {
		m: MeetingRow;
		content: Content;
		/** Legacy separate meeting summary revisions, folded into the unified block as during-meeting notes. */
		revisions?: Revision[];
		/** Submitted written updates, displayed on top of the agenda (and in Presentation mode). */
		updates?: { member_id: number; name: string; body: string }[];
		started?: boolean;
		ended?: boolean;
		zone?: string;
		viewerId?: number;
		canEditUpdates?: boolean;
		mayWriteUpdate?: boolean;
		requestsUpdates?: boolean;
		roster?: { id: number; name: string; status?: string | null }[];
		actionPeople?: { id: number; name: string }[];
		defaultDue?: string;
		liveState?: MeetingLiveSnapshot;
		presenting?: boolean;
		presentSize?: number;
		children?: Snippet;
	} = $props();

	/** Prefix plain lines with `> ` so legacy separate meeting notes render in during-meeting style. */
	function asNoteLines(text: string) {
		return text
			.split(/\r?\n/)
			.map((line) => {
				const trimmed = line.trim();
				if (!trimmed) return '';
				return trimmed.startsWith('>') ? line : `> ${line}`;
			})
			.join('\n')
			.trim();
	}

	/** Combine m.agenda, any legacy structured agenda items, and any legacy meeting notes into one unified doc. */
	const fullAgenda = $derived.by(() => {
		const rawAgenda = m.agenda.trim();
		const legacy = content.agenda.filter((a) => !a.removed);
		const noteParts: string[] = [];
		if (m.notes.trim()) noteParts.push(m.notes.trim());
		const latest = new Map<string, Revision>();
		for (const r of revisions) latest.set(r.entry_id, r);
		for (const r of latest.values()) {
			if (r.body.trim()) noteParts.push(r.body.trim());
		}
		if (isRichHtml(rawAgenda)) {
			const htmlParts = [rawAgenda];
			if (legacy.length) {
				const lines = legacy.map((item) => {
					const dur = item.duration_minutes > 0 ? ` (~${item.duration_minutes} min)` : '';
					const note = item.body?.trim() ? `\n  - ${item.body.trim().replace(/\n/g, '\n  ')}` : '';
					return `- **${item.title}**${dur}${note}`;
				});
				htmlParts.push(toEditorHtml(lines.join('\n')));
			}
			if (noteParts.length) {
				htmlParts.push(toEditorHtml(asNoteLines(noteParts.join('\n\n'))));
			}
			return htmlParts.join('');
		}
		const parts: string[] = [];
		if (rawAgenda) parts.push(rawAgenda);
		if (legacy.length) {
			const lines = legacy.map((item) => {
				const dur = item.duration_minutes > 0 ? ` (~${item.duration_minutes} min)` : '';
				const note = item.body?.trim() ? `\n  - ${item.body.trim().replace(/\n/g, '\n  ')}` : '';
				return `- **${item.title}**${dur}${note}`;
			});
			parts.push(lines.join('\n'));
		}
		if (noteParts.length) parts.push(asNoteLines(noteParts.join('\n\n')));
		return parts.join('\n\n');
	});

	// Local live state so reading, editing, and presenting are always one single view with zero reloads.
	let agendaOverride = $state<string | null>(null);
	let updatesOverride = $state<{ member_id: number; name: string; body: string }[] | null>(null);
	let lastMeetingId = $state(0);
	$effect(() => {
		if (m.id !== lastMeetingId) {
			lastMeetingId = m.id;
			agendaOverride = null;
			updatesOverride = null;
		}
	});
	const displayedAgenda = $derived(agendaOverride ?? fullAgenda);
	const displayedUpdates = $derived(updatesOverride ?? updates);
	// Live roster with polled attendance overrides so counts reflect ONLY actual attendees (present/late).
	let attendanceOverride = $state<Record<number, string | null>>({});
	const liveRoster = $derived(
		roster.map((r) => ({
			...r,
			status: r.id in attendanceOverride ? attendanceOverride[r.id] : (r.status ?? null)
		}))
	);
	const attendingRoster = $derived.by(() => {
		const presentOnly = liveRoster.filter((r) => r.status === 'present' || r.status === 'late');
		if (presentOnly.length > 0) return presentOnly;
		return liveRoster.filter((r) => r.status !== 'absent' && r.status !== 'excused');
	});

	// For meetings that request written updates, include expected attending members (excluding absent/excused).
	const updateCards = $derived.by(() => {
		const byId = new Map(displayedUpdates.map((u) => [u.member_id, u]));
		const out: { member_id: number; name: string; body: string }[] = [...displayedUpdates];
		if (requestsUpdates) {
			for (const r of attendingRoster) {
				if (byId.has(r.id)) continue;
				if (r.id === m.host_id || r.id === m.cohost_id) continue;
				out.push({ member_id: r.id, name: r.name, body: '' });
			}
		}
		return out;
	});

	const submittedUpdateCount = $derived(updateCards.filter((u) => u.body.trim().length > 0).length);
	let updatesOpen = $state(false);
	let mode = $state<'before' | 'during'>('before');
	let presentAddedUpdateIds = $state<number[]>([]);
	let updateEditors: Record<number, AgendaDocEditor | null> = {};
	let agendaEditor = $state<AgendaDocEditor | null>(null);
	let liveBar = $state<MeetingLiveBar | null>(null);
	const agendaTimeboxes = $derived(extractAgendaTimeboxes(displayedAgenda));

	// Synced live timer & embedded block store pushed from the single MeetingLiveBar instance.
	let liveTimerState = $state<LiveTimerState | null>(null);
	let liveRemainingSec = $state(0);
	let canManageLive = $state(false);
	let activeTimerVisibleInAgenda = $state(false);
	let updatesTimerMenu = $state(false);
	let updatesTimerMin = $state(3);
	const hasUpdatesTimer = $derived(
		!!(
			liveTimerState &&
			(liveTimerState.durationSec > 0 || !!liveTimerState.endsAt || liveTimerState.remainingSec > 0) &&
			liveTimerState.label.toLowerCase() === 'written updates'
		)
	);
	const updatesTimerExpired = $derived(
		hasUpdatesTimer && liveRemainingSec === 0 && !!(liveTimerState?.expired || liveTimerState?.running)
	);
	const updatesTimerWarn = $derived(
		hasUpdatesTimer && liveRemainingSec > 0 && liveRemainingSec <= 30 && !!liveTimerState?.running
	);

	function startUpdatesTimer(mins: number) {
		updatesTimerMenu = false;
		liveBar?.startTimer(Math.max(1, Math.min(180, Math.round(mins) || 3)), 'Written updates');
	}

	let liveBlockStore = $state<LiveBlockStore>({
		meetingId: 0,
		snap: {
			serverNow: '',
			canManage: false,
			timer: { label: '', durationSec: 0, endsAt: '', remainingSec: 0, running: false, expired: false },
			activeRound: null,
			roundsById: {},
			decisionsById: {},
			recentRounds: []
		},
		liveTimer: null,
		liveRemainingSec: 0,
		inPresent: false,
		rosterCount: 0,
		attendees: [],
		actionPeople: [],
		defaultDue: '',
		canCreateAction: false,
		onActionCreated: undefined,
		onStartTimer: undefined,
		onPauseTimer: undefined,
		onResumeTimer: undefined,
		onAddMinute: undefined,
		onClearTimer: undefined
	});

	$effect(() => {
		liveBlockStore.meetingId = m.id;
		liveBlockStore.liveTimer = liveTimerState;
		liveBlockStore.liveRemainingSec = liveRemainingSec;
		liveBlockStore.inPresent = presenting;
		liveBlockStore.rosterCount = attendingRoster.length;
		liveBlockStore.attendees = liveRoster.map((r) => ({
			id: r.id,
			name: r.name,
			status: r.status
		}));
		liveBlockStore.actionPeople = actionPeople;
		liveBlockStore.defaultDue = defaultDue;
		liveBlockStore.canCreateAction = canEditUpdates;
		liveBlockStore.onActionCreated = () => {
			invalidateAll().catch(() => {});
		};
		liveBlockStore.onStartTimer = (mins, label) => liveBar?.startTimer(mins, label);
		liveBlockStore.onPauseTimer = () => liveBar?.pauseTimer();
		liveBlockStore.onResumeTimer = () => liveBar?.resumeTimer();
		liveBlockStore.onAddMinute = () => liveBar?.addMinute();
		liveBlockStore.onClearTimer = () => liveBar?.clearTimer();
	});

	/** Merge live-polled written updates, agenda blocks, and attendance without interrupting local typing. */
	function mergeLiveSnapshot(snap: MeetingLiveSnapshot) {
		liveBlockStore.snap = snap;
		if (snap.attendanceById) {
			attendanceOverride = snap.attendanceById;
		}
		if (Array.isArray(snap.updates)) {
			const current = displayedUpdates;
			const localById = new Map(current.map((u) => [u.member_id, u]));
			const merged: { member_id: number; name: string; body: string }[] = [];
			const seen = new Set<number>();
			for (const incoming of snap.updates) {
				seen.add(incoming.member_id);
				const editingThis = updateTimers.has(incoming.member_id) || !!updateEditors[incoming.member_id]?.isFocused();
				if (editingThis && localById.has(incoming.member_id)) {
					merged.push(localById.get(incoming.member_id)!);
				} else {
					merged.push({ member_id: incoming.member_id, name: incoming.name, body: incoming.body });
				}
				if (presenting && incoming.body.trim().length > 0 && !presentAddedUpdateIds.includes(incoming.member_id)) {
					presentAddedUpdateIds = [...presentAddedUpdateIds, incoming.member_id];
				}
			}
			// Keep any brand-new local draft update not yet persisted to server.
			for (const local of current) {
				if (!seen.has(local.member_id) && (updateTimers.has(local.member_id) || updateEditors[local.member_id]?.isFocused())) {
					merged.push(local);
				}
			}
			const changed =
				merged.length !== current.length ||
				merged.some(
					(u, i) =>
						u.member_id !== current[i]?.member_id ||
						sanitizeDocHtml(u.body) !== sanitizeDocHtml(current[i]?.body ?? '')
				);
			if (changed) {
				updatesOverride = merged;
			}
		}
		if (typeof snap.agenda === 'string' && snap.agenda.trim()) {
			const recentlyEdited = Date.now() - lastLocalAgendaEditAt < 4000;
			const locallyDirty = pendingText !== null || saveStatus === 'saving' || recentlyEdited || !!agendaEditor?.isFocused();
			if (!locallyDirty && sanitizeDocHtml(snap.agenda) !== sanitizeDocHtml(displayedAgenda)) {
				agendaOverride = snap.agenda;
			}
		}
	}

	$effect(() => {
		if (liveState && !liveBlockStore.snap.serverNow) {
			liveBlockStore.snap = liveState;
		}
	});

	function insertLiveNotes(html: string) {
		if (agendaEditor) {
			agendaEditor.appendHtml(html);
		} else {
			handleDocChange(`${displayedAgenda}${html}`, true);
		}
	}

	function launchInlineBlock(kind: 'ask' | 'decision', prefill = '') {
		agendaEditor?.openInlineComposer(kind, prefill);
	}

	function launchLiveTimer(label = '') {
		liveBar?.openTimerLauncher(label);
	}

	async function addNoteToUpdate(memberId: number, inPresent: boolean) {
		if (inPresent && !presentAddedUpdateIds.includes(memberId)) {
			presentAddedUpdateIds = [...presentAddedUpdateIds, memberId];
			await tick();
		}
		updateEditors[memberId]?.addNote();
	}

	// Auto-save state (Google Docs style)
	let saveStatus = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
	let savedAt = $state('');
	let saveTimer: ReturnType<typeof setTimeout> | null = null;
	let pendingText: string | null = null;
	let lastLocalAgendaEditAt = 0;
	const seenBlockKeys = new Set<string>();
	const removedBlockKeys = new Set<string>();

	function recordSeenBlocks(html: string) {
		for (const b of extractEmbeddedBlocks(html)) {
			seenBlockKeys.add(b.key);
			removedBlockKeys.delete(b.key);
		}
	}

	$effect(() => {
		recordSeenBlocks(displayedAgenda);
	});

	async function persistAgendaText(text: string): Promise<boolean> {
		recordSeenBlocks(text);
		const fd = new FormData();
		fd.set('agenda', text);
		fd.set('unified_notes', '1');
		fd.set('seen_blocks', Array.from(seenBlockKeys).join(','));
		if (removedBlockKeys.size > 0) {
			fd.set('removed_blocks', Array.from(removedBlockKeys).join(','));
		}
		const res = await fetch(`/meetings/${m.id}/agenda`, {
			method: 'POST',
			body: fd,
			headers: { accept: 'application/json' }
		});
		if (res.ok) {
			const data = (await res.json().catch(() => null)) as { ok?: boolean; agenda?: string } | null;
			if (data?.agenda && sanitizeDocHtml(data.agenda) !== sanitizeDocHtml(text)) {
				recordSeenBlocks(data.agenda);
				if (!agendaEditor?.isFocused()) {
					agendaOverride = data.agenda;
				}
			}
		}
		return res.ok;
	}

	async function flushSave() {
		if (saveTimer) {
			clearTimeout(saveTimer);
			saveTimer = null;
		}
		const text = pendingText;
		if (text === null) return;
		pendingText = null;
		saveStatus = 'saving';
		try {
			const ok = await persistAgendaText(text);
			if (!ok) {
				saveStatus = 'error';
				return;
			}
			saveStatus = 'saved';
			lastLocalAgendaEditAt = Date.now();
			savedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
		} catch {
			saveStatus = 'error';
		}
	}

	function handleDocChange(nextMarkdown: string, immediate = false) {
		lastLocalAgendaEditAt = Date.now();
		agendaOverride = nextMarkdown;
		pendingText = nextMarkdown;
		if (saveTimer) {
			clearTimeout(saveTimer);
			saveTimer = null;
		}
		if (immediate) {
			flushSave();
		} else {
			saveStatus = 'saving';
			saveTimer = setTimeout(flushSave, 600);
		}
	}

	// Live Google Docs auto-save for written updates (same WYSIWYG style as the agenda, no raw Markdown textarea).
	const myUpdate = $derived(displayedUpdates.find((u) => u.member_id === viewerId));
	let updateTimers = new Map<number, ReturnType<typeof setTimeout>>();

	function canEditUpdate(memberId: number) {
		return canEditUpdates || (!ended && memberId === viewerId);
	}

	async function persistUpdate(memberId: number, body: string) {
		saveStatus = 'saving';
		try {
			const fd = new FormData();
			fd.set('body', body);
			if (memberId > 0 && memberId !== viewerId) fd.set('member_id', String(memberId));
			const res = await fetch(`/meetings/${m.id}/update`, {
				method: 'POST',
				body: fd,
				headers: { accept: 'application/json' }
			});
			if (!res.ok) {
				saveStatus = 'error';
				return;
			}
			saveStatus = 'saved';
			lastLocalAgendaEditAt = Date.now();
			savedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
		} catch {
			saveStatus = 'error';
		}
	}

	function handleUpdateChange(memberId: number, nextBody: string, immediate = false) {
		const current = displayedUpdates.slice();
		const idx = current.findIndex((u) => u.member_id === memberId);
		if (idx !== -1) {
			current[idx] = { ...current[idx], body: nextBody };
		} else if (nextBody.trim()) {
			const name = roster.find((r) => r.id === memberId)?.name ?? actionPeople.find((p) => p.id === memberId)?.name ?? 'Member';
			current.push({ member_id: memberId, name, body: nextBody });
		}
		updatesOverride = current;

		const prev = updateTimers.get(memberId);
		if (prev) clearTimeout(prev);
		if (immediate) {
			updateTimers.delete(memberId);
			persistUpdate(memberId, nextBody);
		} else {
			saveStatus = 'saving';
			updateTimers.set(
				memberId,
				setTimeout(() => {
					updateTimers.delete(memberId);
					persistUpdate(memberId, nextBody);
				}, 600)
			);
		}
	}

	function startMyNewUpdate() {
		if (myUpdate) return;
		const personName = actionPeople.find((p) => p.id === viewerId)?.name ?? 'You';
		updatesOverride = [...displayedUpdates, { member_id: viewerId, name: personName, body: '' }];
	}

	function startPresent() {
		presentAddedUpdateIds = updateCards.filter((u) => u.body.trim().length > 0).map((u) => u.member_id);
		presenting = true;
	}

	export function flushBeforeExit() {
		flushSave();
	}

	/** Exact current YYYY-MM-DD and HH:MM:SS in the club's time zone. */
	function clubClock(now = new Date()) {
		const parts = new Intl.DateTimeFormat('en-CA', {
			timeZone: zone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			hourCycle: 'h23'
		}).formatToParts(now);
		const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
		return {
			date: `${get('year')}-${get('month')}-${get('day')}`,
			time: `${get('hour')}:${get('minute')}`,
			seconds: Number(get('second'))
		};
	}

	function hasStartedNow(now = new Date()) {
		if (started) return true;
		const { date, time } = clubClock(now);
		return date > m.date || (date === m.date && (!m.time || time >= m.time));
	}

	onMount(() => {
		const nowStarted = hasStartedNow();
		mode = nowStarted ? 'during' : 'before';

		if (location.hash === '#write-update' || location.hash === '#updates') {
			updatesOpen = true;
			if (location.hash === '#write-update' && mayWriteUpdate && !myUpdate) {
				startMyNewUpdate();
			}
		}

		// If the meeting hasn't started yet, switch sharply to During-meeting notes the exact second it starts.
		let timer: ReturnType<typeof setTimeout> | null = null;
		const scheduleCheck = () => {
			if (hasStartedNow()) {
				mode = 'during';
				return;
			}
			const { seconds } = clubClock();
			const msToNextMinute = (60 - seconds) * 1000 + 50;
			timer = setTimeout(scheduleCheck, msToNextMinute);
		};
		if (!nowStarted) scheduleCheck();

		return () => {
			if (timer) clearTimeout(timer);
			flushSave();
		};
	});
</script>

{#snippet updatesTimerControls()}
	{#if hasUpdatesTimer && liveTimerState}
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<span
			class="upd-timer-pill"
			class:is-warn={updatesTimerWarn}
			class:is-expired={updatesTimerExpired}
			onclick={(e) => {
				e.preventDefault();
				e.stopPropagation();
			}}
		>
			<span class="upd-timer-clock">{formatCountdown(liveRemainingSec)}</span>
			{#if updatesTimerExpired}<span class="upd-timer-up">UP</span>{/if}
			{#if canManageLive}
				{#if liveTimerState.running}
					<button type="button" class="upd-tctl" title="Pause" onclick={() => liveBar?.pauseTimer()}>⏸</button>
				{:else if liveRemainingSec > 0}
					<button type="button" class="upd-tctl" title="Resume" onclick={() => liveBar?.resumeTimer()}>▶</button>
				{/if}
				<button type="button" class="upd-tctl" title="Add 1 minute" onclick={() => liveBar?.addMinute()}>+1m</button>
				<button type="button" class="upd-tctl" title="Stop timer" onclick={() => liveBar?.clearTimer()}>×</button>
			{/if}
		</span>
	{:else if canManageLive}
		<button
			type="button"
			class="upd-timer-btn"
			title="Start optional countdown timer for written updates"
			onclick={(e) => {
				e.preventDefault();
				e.stopPropagation();
				updatesTimerMenu = !updatesTimerMenu;
			}}
		>⏱ Timer</button>
	{/if}
{/snippet}

{#snippet updatesTimerBar()}
	{#if updatesTimerMenu && canManageLive}
		<form
			class="upd-timer-bar"
			onsubmit={(e) => {
				e.preventDefault();
				startUpdatesTimer(updatesTimerMin);
			}}
		>
			<span class="hint">Written updates timer:</span>
			{#each [2, 3, 5, 10] as mins}
				<button type="button" class="btn small" onclick={() => startUpdatesTimer(mins)}>{mins}m</button>
			{/each}
			<input type="number" min="1" max="180" bind:value={updatesTimerMin} aria-label="Minutes" />
			<span class="hint">min</span>
			<button type="submit" class="btn small primary">Start</button>
			<button type="button" class="btn small ghost" onclick={() => (updatesTimerMenu = false)}>Cancel</button>
		</form>
	{/if}
{/snippet}

{#snippet writtenUpdatesBlock(inPresent: boolean)}
	{#if updateCards.length > 0}
		{#if inPresent}
			{@const shownSet = new Set(presentAddedUpdateIds)}
			{@const shownUpdates = updateCards.filter((u) => shownSet.has(u.member_id) || u.body.trim().length > 0)}
			{@const missingUpdates = updateCards.filter((u) => !shownSet.has(u.member_id) && u.body.trim().length === 0)}
			<details class="agenda-updates agenda-updates-below present-updates" open={shownUpdates.length > 0 || canEditUpdates}>
				<summary class="agenda-updates-summary">
					<span class="agenda-updates-title">Written updates</span>
					<span class="updates-count">{submittedUpdateCount}/{updateCards.length} submitted</span>
					{@render updatesTimerControls()}
				</summary>
				{@render updatesTimerBar()}
				{#if shownUpdates.length > 0}
					<div class="agenda-updates-list">
						{#each shownUpdates as u (u.member_id)}
							<div class="agenda-update-item">
								<div class="update-item-head">
									<p class="update-who">
										<a href="/people/{u.member_id}" target="_blank" rel="noopener noreferrer">{u.name}</a>
									</p>
									{#if canEditUpdate(u.member_id)}
										<button
											type="button"
											class="btn small ghost add-note-btn"
											onclick={() => addNoteToUpdate(u.member_id, true)}
										>+ Add note</button>
									{/if}
								</div>
								<AgendaDocEditor
									bind:this={updateEditors[u.member_id]}
									value={u.body}
									{mode}
									meetingId={m.id}
									meetingTitle={m.title}
									teamId={m.team_id}
									canCreateAction={canEditUpdates}
									{actionPeople}
									{defaultDue}
									{inPresent}
									{presentSize}
									readOnly={!canEditUpdate(u.member_id)}
									showToolbar={false}
									compact={true}
									placeholder="Add notes for {u.name}…"
									onChange={(next, immediate) => handleUpdateChange(u.member_id, next, immediate)}
									onActionCreated={() => {
										invalidateAll().catch(() => {});
									}}
								/>
							</div>
						{/each}
					</div>
				{/if}
				{#if missingUpdates.length > 0 && canEditUpdates}
					<details class="present-missing-updates" open>
						<summary class="present-missing-summary">
							Not submitted yet ({missingUpdates.length})
						</summary>
						<div class="present-missing-list">
							{#each missingUpdates as u (u.member_id)}
								<div class="present-missing-row">
									<a href="/people/{u.member_id}" target="_blank" rel="noopener noreferrer">{u.name}</a>
									<button
										type="button"
										class="btn small ghost add-note-btn"
										onclick={() => addNoteToUpdate(u.member_id, true)}
									>+ Add note</button>
								</div>
							{/each}
						</div>
					</details>
				{/if}
			</details>
		{:else}
			<details class="agenda-updates agenda-updates-below" id="updates" bind:open={updatesOpen}>
				<summary class="agenda-updates-summary" id="write-update">
					<span class="agenda-updates-title">Written updates</span>
					<span class="updates-count">{submittedUpdateCount}/{updateCards.length} submitted</span>
					{@render updatesTimerControls()}
				</summary>
				{@render updatesTimerBar()}
				<div class="agenda-updates-list">
					{#each updateCards as u (u.member_id)}
						<div class="agenda-update-item">
							<div class="update-item-head">
								<p class="update-who">
									<a href="/people/{u.member_id}" target="_blank" rel="noopener noreferrer">{u.name}</a>
								</p>
								{#if canEditUpdate(u.member_id)}
									<button
										type="button"
										class="btn small ghost add-note-btn"
										onclick={() => addNoteToUpdate(u.member_id, false)}
									>+ Add note</button>
								{/if}
							</div>
							<AgendaDocEditor
								bind:this={updateEditors[u.member_id]}
								value={u.body}
								{mode}
								meetingId={m.id}
								meetingTitle={m.title}
								teamId={m.team_id}
								canCreateAction={canEditUpdates}
								{actionPeople}
								{defaultDue}
								{inPresent}
								{presentSize}
								readOnly={!canEditUpdate(u.member_id)}
								showToolbar={false}
								compact={true}
								placeholder="Write your update…"
								onChange={(next, immediate) => handleUpdateChange(u.member_id, next, immediate)}
								onActionCreated={() => {
									invalidateAll().catch(() => {});
								}}
							/>
						</div>
					{/each}
				</div>
			</details>
		{/if}
	{/if}
{/snippet}

<section
	class="card stack meeting-doc meeting-before-card"
	class:is-during-mode={mode === 'during'}
	class:is-present-doc={presenting}
	style={presenting ? `--present-size: ${presentSize}rem;` : undefined}
	aria-label="Agenda and meeting notes"
	id="agenda"
>
	<div class="agenda-heading">
		<div class="agenda-title-group">
			<h2 class="section-title" style="margin: 0;">Agenda &amp; notes</h2>
			{#if saveStatus === 'saving'}
				<span class="save-pill">Saving…</span>
			{:else if saveStatus === 'saved'}
				<span class="save-pill">Saved {savedAt}</span>
			{:else if saveStatus === 'error'}
				<button type="button" class="save-pill save-pill-err" onclick={flushSave}>Retry save</button>
			{/if}
		</div>
		<div class="agenda-controls">
			{#if presenting && canManageLive}
				<button type="button" class="btn small ghost" onmousedown={(e) => e.preventDefault()} onclick={() => launchInlineBlock('ask')}>+ Ask</button>
				<button type="button" class="btn small ghost" onmousedown={(e) => e.preventDefault()} onclick={() => launchInlineBlock('decision')}>+ Decision</button>
			{/if}
			<div class="seg mode-toggle" role="group" aria-label="What you’re writing">
				<button type="button" class:active={mode === 'before'} aria-pressed={mode === 'before'} onclick={() => (mode = 'before')}>Agenda</button>
				<button type="button" class:active={mode === 'during'} class:during-btn={mode === 'during'} aria-pressed={mode === 'during'} onclick={() => (mode = 'during')}>Notes</button>
			</div>
			{#if !presenting}
				<button type="button" class="btn small ghost" onclick={startPresent} title="Clean presentation view (keeps tabs visible)">Present</button>
			{/if}
		</div>
	</div>

	{@render writtenUpdatesBlock(presenting)}

	<AgendaDocEditor
		bind:this={agendaEditor}
		value={displayedAgenda}
		{mode}
		meetingId={m.id}
		meetingTitle={m.title}
		teamId={m.team_id}
		canCreateAction={canEditUpdates}
		{actionPeople}
		{defaultDue}
		inPresent={presenting}
		{presentSize}
		showToolbar={!presenting}
		enableItemLive={!!liveState}
		liveTimer={liveTimerState}
		{liveRemainingSec}
		{canManageLive}
		{liveBlockStore}
		onLivePost={(payload) => liveBar ? liveBar.postAction(payload) : Promise.resolve(false)}
		onCreateAskBlock={(prompt) => liveBar ? liveBar.createEmbeddedBlock({ action: 'ask_create', prompt }) : Promise.resolve(null)}
		onCreateDecisionBlock={(title, rule) => liveBar ? liveBar.createEmbeddedBlock({ action: 'decision_create', title, rule }) : Promise.resolve(null)}
		onRemoveBlock={(key) => {
			removedBlockKeys.add(key);
		}}
		onChange={handleDocChange}
		onSaveNow={flushSave}
		onActionCreated={() => invalidateAll().catch(() => {})}
		onStartVote={(prompt) => launchInlineBlock('decision', prompt)}
		onStartInput={(prompt) => launchInlineBlock('ask', prompt)}
		onStartTimer={(label) => launchLiveTimer(label)}
		onStartItemTimer={(mins, label) => liveBar?.startTimer(mins, label)}
		onPauseTimer={() => liveBar?.pauseTimer()}
		onResumeTimer={() => liveBar?.resumeTimer()}
		onAddMinute={() => liveBar?.addMinute()}
		onClearTimer={() => liveBar?.clearTimer()}
		onActiveItemVisibilityChange={(visible) => (activeTimerVisibleInAgenda = visible)}
	/>

	{#if liveState}
		<MeetingLiveBar
			bind:this={liveBar}
			meetingId={m.id}
			initialState={liveState}
			timeboxes={agendaTimeboxes}
			rosterCount={attendingRoster.length}
			inPresent={presenting}
			{activeTimerVisibleInAgenda}
			onInsertNotes={insertLiveNotes}
			onLiveStateChange={(st) => {
				mergeLiveSnapshot(st.snap);
				liveTimerState = st.timer;
				liveRemainingSec = st.remainingSec;
				canManageLive = st.canManage;
			}}
		/>
	{/if}

	{@render children?.()}
</section>

<style>
	.agenda-title-group {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}
	.save-pill {
		font-size: 0.76rem;
		color: var(--muted);
		background: transparent;
		border: 0;
		padding: 0;
	}
	.save-pill-err {
		color: var(--bad, #f87171);
		cursor: pointer;
		text-decoration: underline;
	}
	.agenda-controls {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.mode-toggle {
		display: inline-flex;
		padding: 2px;
		gap: 2px;
	}
	.mode-toggle button {
		border: 0;
		background: transparent;
		color: var(--muted);
		font: 600 0.78rem/1.2 var(--sans);
		padding: 5px 10px;
		border-radius: 7px;
		cursor: pointer;
		transition: background-color 0.14s ease, color 0.14s ease;
	}
	.mode-toggle button.active {
		background: var(--raised);
		color: var(--fg);
	}
	.mode-toggle button.during-btn {
		background: color-mix(in srgb, var(--blue) 22%, var(--surface));
		color: var(--blue);
	}
	.during-edit-btn {
		border-color: color-mix(in srgb, var(--blue) 45%, var(--line));
		color: var(--blue);
	}
	.is-during-mode {
		border-color: color-mix(in srgb, var(--blue) 32%, var(--line));
	}
	.is-present-doc {
		border: 0;
		background: transparent;
		padding: 0;
		box-shadow: none;
	}
	.agenda-updates {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.agenda-updates-below {
		margin-top: 2px;
		margin-bottom: 10px;
		padding-bottom: 14px;
		border-bottom: 1px solid var(--line);
	}
	.agenda-updates-summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		cursor: pointer;
		list-style: none;
		user-select: none;
		padding: 2px 0;
	}
	.agenda-updates-summary::-webkit-details-marker {
		display: none;
	}
	.agenda-updates-summary::after {
		content: '▸';
		font-size: 0.8rem;
		color: var(--muted);
		transition: transform 0.14s ease;
	}
	.agenda-updates[open] > .agenda-updates-summary::after {
		transform: rotate(90deg);
	}
	.updates-count {
		margin-left: auto;
		margin-right: 6px;
		font-size: 0.78rem;
		color: var(--muted);
	}
	.agenda-updates-list {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin-top: 10px;
	}
	.agenda-updates-title {
		margin: 0;
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--muted);
	}
	.agenda-update-item {
		padding: 10px 14px;
		border-radius: 10px;
		background: color-mix(in srgb, var(--surface-2) 75%, var(--bg));
		border: 1px solid var(--line);
	}
	.update-item-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 4px;
	}
	.update-item-actions {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		flex-shrink: 0;
	}
	.agenda-update-item .update-who {
		margin: 0;
		font-weight: 600;
	}
	.update-edit-form {
		margin-top: 6px;
		gap: 8px;
	}
	.update-edit-actions {
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}
	.present-update-textarea {
		font-size: var(--present-size, 1.35rem);
		line-height: 1.55;
		padding: 12px 14px;
	}
	.present-updates {
		margin-top: 0;
		margin-bottom: 22px;
		padding-bottom: 20px;
		border-bottom: 1px solid var(--line);
	}
	.add-note-btn {
		font-size: 0.78rem;
		color: var(--blue, #60a5fa);
		padding: 2px 8px;
		min-height: 26px;
		opacity: 0.85;
	}
	.add-note-btn:hover {
		opacity: 1;
		background: color-mix(in srgb, var(--blue, #60a5fa) 14%, transparent);
	}
	.present-missing-updates {
		margin-top: 12px;
	}
	.present-missing-summary {
		cursor: pointer;
		font-size: 0.85rem;
		color: var(--muted);
		user-select: none;
		padding: 4px 0;
	}
	.present-missing-list {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 8px;
	}
	.present-missing-row {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 4px 8px 4px 12px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 70%, var(--bg));
		font-size: 0.85rem;
	}
	.present-missing-row a {
		text-decoration: none;
		font-weight: 500;
	}
	.present-missing-row a:hover {
		text-decoration: underline;
	}
	.upd-timer-btn {
		display: inline-flex;
		align-items: center;
		height: 24px;
		padding: 0 8px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: transparent;
		color: var(--muted);
		font: 600 0.74rem/1 var(--sans);
		cursor: pointer;
	}
	.upd-timer-btn:hover {
		border-color: var(--line-strong);
		color: var(--fg);
		background: var(--raised);
	}
	.upd-timer-pill {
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
	.upd-timer-pill.is-warn {
		border-color: color-mix(in srgb, #f59e0b 65%, var(--line));
		background: color-mix(in srgb, #f59e0b 16%, var(--surface));
	}
	.upd-timer-pill.is-expired {
		border-color: color-mix(in srgb, var(--accent) 75%, var(--line));
		background: color-mix(in srgb, var(--accent) 20%, var(--surface));
	}
	.upd-timer-clock {
		font: 750 0.8rem/1 var(--mono);
		font-variant-numeric: tabular-nums;
	}
	.upd-timer-pill.is-warn .upd-timer-clock { color: #fbbf24; }
	.upd-timer-pill.is-expired .upd-timer-clock { color: #fda4af; }
	.upd-timer-up {
		font: 800 0.64rem/1 var(--sans);
		color: #fda4af;
	}
	.upd-tctl {
		border: 0;
		background: color-mix(in srgb, var(--fg) 10%, transparent);
		color: var(--fg);
		font: 600 0.7rem/1 var(--sans);
		height: 19px;
		padding: 0 5px;
		border-radius: 999px;
		cursor: pointer;
	}
	.upd-tctl:hover {
		background: color-mix(in srgb, var(--fg) 20%, transparent);
	}
	.upd-timer-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin-top: 8px;
		padding: 7px 10px;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: var(--surface-2);
	}
	.upd-timer-bar input {
		width: 56px;
		height: 28px;
		padding: 0 6px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: var(--bg);
		color: var(--fg);
		font: 600 0.8rem/1 var(--mono);
	}
</style>
