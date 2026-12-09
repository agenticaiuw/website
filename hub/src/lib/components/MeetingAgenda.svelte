<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { extractEmbeddedBlocks, isRichHtml, sanitizeDocHtml, toEditorHtml } from '$lib/doc-html';
	import { formatCountdown, type Content, type LiveTimerState, type MeetingLiveSnapshot, type Revision } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';
	import AgendaDocEditor from './AgendaDocEditor.svelte';
	import type { LiveBlockStore } from './InlineAgendaBlock.svelte';
	import MeetingLiveBar from './MeetingLiveBar.svelte';

	type Props = {
		m: MeetingRow; content: Content; revisions?: Revision[];
		updates?: { member_id: number; name: string; body: string }[];
		started?: boolean; ended?: boolean; zone?: string; viewerId?: number;
		canEditUpdates?: boolean; mayWriteUpdate?: boolean; requestsUpdates?: boolean;
		roster?: { id: number; name: string; status?: string | null }[];
		actionPeople?: { id: number; name: string }[];
		defaultDue?: string; liveState?: MeetingLiveSnapshot; presenting?: boolean; presentSize?: number;
		children?: Snippet;
	};

	let {
		m, content, revisions = [], updates = [], started = false, ended = false, zone = 'America/Chicago',
		viewerId = 0, canEditUpdates = false, mayWriteUpdate = false, requestsUpdates = false,
		roster = [], actionPeople = [], defaultDue = '', liveState, presenting = $bindable(false), presentSize = 1.3, children
	}: Props = $props();

	const asNoteLines = (text: string) =>
		text.split(/\r?\n/).map((l) => (l.trim() ? (l.trim().startsWith('>') ? l : `> ${l}`) : '')).join('\n').trim();

	const fullAgenda = $derived.by(() => {
		const raw = m.agenda.trim();
		const legacy = content.agenda.filter((a) => !a.removed);
		const notes: string[] = m.notes.trim() ? [m.notes.trim()] : [];
		for (const r of new Map(revisions.map((r) => [r.entry_id, r])).values()) if (r.body.trim()) notes.push(r.body.trim());
		const legacyMd = legacy.map((a) => `- **${a.title}**${a.duration_minutes > 0 ? ` (~${a.duration_minutes} min)` : ''}${a.body?.trim() ? `\n  - ${a.body.trim().replace(/\n/g, '\n  ')}` : ''}`).join('\n');
		const notesMd = notes.length ? asNoteLines(notes.join('\n\n')) : '';
		return isRichHtml(raw)
			? [raw, legacyMd ? toEditorHtml(legacyMd) : '', notesMd ? toEditorHtml(notesMd) : ''].filter(Boolean).join('')
			: [raw, legacyMd, notesMd].filter(Boolean).join('\n\n');
	});

	let agendaOverride = $state<string | null>(null);
	let updatesOverride = $state<{ member_id: number; name: string; body: string }[] | null>(null);
	let lastMeetingId = $state(0);
	$effect(() => { if (m.id !== lastMeetingId) ((lastMeetingId = m.id), (agendaOverride = null), (updatesOverride = null)); });
	const displayedAgenda = $derived(agendaOverride ?? fullAgenda);
	const displayedUpdates = $derived(updatesOverride ?? updates);

	let attendanceOverride = $state<Record<number, string | null>>({});
	const liveRoster = $derived(roster.map((r) => ({ ...r, status: r.id in attendanceOverride ? attendanceOverride[r.id] : (r.status ?? null) })));
	const attendingRoster = $derived.by(() => {
		const present = liveRoster.filter((r) => r.status === 'present' || r.status === 'late');
		return present.length ? present : liveRoster.filter((r) => r.status !== 'absent' && r.status !== 'excused');
	});

	const updateCards = $derived.by(() => {
		const byId = new Set(displayedUpdates.map((u) => u.member_id));
		const out = [...displayedUpdates];
		if (requestsUpdates) {
			for (const r of attendingRoster) {
				if (!byId.has(r.id) && r.id !== m.host_id && r.id !== m.cohost_id) out.push({ member_id: r.id, name: r.name, body: '' });
			}
		}
		return out;
	});
	const submittedCount = $derived(updateCards.filter((u) => u.body.trim().length > 0).length);

	let updatesOpen = $state(false), mode = $state<'before' | 'during'>('before'), presentAddedIds = $state<number[]>([]);
	let updateEditors: Record<number, AgendaDocEditor | null> = {};
	let agendaEditor = $state<AgendaDocEditor | null>(null), liveBar = $state<MeetingLiveBar | null>(null);
	let liveTimerState = $state<LiveTimerState | null>(null), liveRemainingSec = $state(0), canManageLive = $state(false);
	let activeTimerVisibleInAgenda = $state(false), updatesTimerMenu = $state(false), updatesTimerMin = $state(3);

	const hasUpdatesTimer = $derived(!!(liveTimerState && (liveTimerState.durationSec > 0 || liveTimerState.endsAt || liveTimerState.remainingSec > 0) && liveTimerState.label.toLowerCase() === 'written updates'));
	const updatesTimerExpired = $derived(hasUpdatesTimer && liveRemainingSec === 0 && !!(liveTimerState?.expired || liveTimerState?.running));
	const updatesTimerWarn = $derived(hasUpdatesTimer && liveRemainingSec > 0 && liveRemainingSec <= 30 && !!liveTimerState?.running);

	let liveBlockStore = $state<LiveBlockStore>({
		meetingId: 0,
		snap: { serverNow: '', canManage: false, timer: { label: '', durationSec: 0, endsAt: '', remainingSec: 0, running: false, expired: false }, activeRound: null, roundsById: {}, decisionsById: {}, recentRounds: [] },
		liveTimer: null, liveRemainingSec: 0, inPresent: false, rosterCount: 0, attendees: []
	});

	$effect(() => {
		Object.assign(liveBlockStore, {
			meetingId: m.id, liveTimer: liveTimerState, liveRemainingSec, inPresent: presenting,
			rosterCount: attendingRoster.length, attendees: liveRoster,
			onPost: (p: Record<string, unknown>) => (liveBar ? liveBar.postAction(p) : Promise.resolve(false)),
			onCreateAsk: (prompt: string) => (liveBar ? liveBar.createEmbeddedBlock({ action: 'ask_create', prompt }) : Promise.resolve(null)),
			onCreateDecision: (title: string, rule: string) => (liveBar ? liveBar.createEmbeddedBlock({ action: 'decision_create', title, rule }) : Promise.resolve(null)),
			onStartTimer: (mins: number, label: string) => liveBar?.startTimer(mins, label),
			onPauseTimer: () => liveBar?.pauseTimer(), onResumeTimer: () => liveBar?.resumeTimer(),
			onAddMinute: () => liveBar?.addMinute(), onClearTimer: () => liveBar?.clearTimer()
		});
		if (liveState && !liveBlockStore.snap.serverNow) liveBlockStore.snap = liveState;
	});

	let saveStatus = $state<'idle' | 'saving' | 'saved' | 'error'>('idle'), savedAt = $state('');
	let saveTimer: ReturnType<typeof setTimeout> | null = null, pendingText: string | null = null, lastLocalEditAt = 0;
	const seenBlockKeys = new Set<string>(), removedBlockKeys = new Set<string>();
	const updateTimers = new Map<number, ReturnType<typeof setTimeout>>();

	function recordSeenBlocks(html: string) {
		for (const b of extractEmbeddedBlocks(html)) (seenBlockKeys.add(b.key), removedBlockKeys.delete(b.key));
	}
	$effect(() => recordSeenBlocks(displayedAgenda));

	function mergeLiveSnapshot(snap: MeetingLiveSnapshot) {
		liveBlockStore.snap = snap;
		if (snap.attendanceById) attendanceOverride = snap.attendanceById;
		if (Array.isArray(snap.updates)) {
			const cur = displayedUpdates, localById = new Map(cur.map((u) => [u.member_id, u])), seen = new Set<number>();
			const merged = snap.updates.map((inc) => {
				seen.add(inc.member_id);
				if (presenting && inc.body.trim() && !presentAddedIds.includes(inc.member_id)) presentAddedIds = [...presentAddedIds, inc.member_id];
				const editing = updateTimers.has(inc.member_id) || !!updateEditors[inc.member_id]?.isFocused();
				return editing && localById.has(inc.member_id) ? localById.get(inc.member_id)! : inc;
			});
			for (const local of cur) if (!seen.has(local.member_id) && (updateTimers.has(local.member_id) || updateEditors[local.member_id]?.isFocused())) merged.push(local);
			if (merged.length !== cur.length || merged.some((u, i) => u.member_id !== cur[i]?.member_id || sanitizeDocHtml(u.body) !== sanitizeDocHtml(cur[i]?.body ?? ''))) updatesOverride = merged;
		}
		if (typeof snap.agenda === 'string' && snap.agenda.trim()) {
			const dirty = pendingText !== null || saveStatus === 'saving' || Date.now() - lastLocalEditAt < 4000 || !!agendaEditor?.isFocused();
			if (!dirty && sanitizeDocHtml(snap.agenda) !== sanitizeDocHtml(displayedAgenda)) agendaOverride = snap.agenda;
		}
	}

	const markSaved = () => {
		saveStatus = 'saved';
		lastLocalEditAt = Date.now();
		savedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
	};

	async function persistAgendaText(text: string) {
		recordSeenBlocks(text);
		const fd = new FormData();
		fd.set('agenda', text);
		fd.set('unified_notes', '1');
		fd.set('seen_blocks', [...seenBlockKeys].join(','));
		if (removedBlockKeys.size) fd.set('removed_blocks', [...removedBlockKeys].join(','));
		const res = await fetch(`/meetings/${m.id}/agenda`, { method: 'POST', body: fd, headers: { accept: 'application/json' } });
		if (res.ok) {
			const data = (await res.json().catch(() => null)) as { agenda?: string } | null;
			if (data?.agenda && sanitizeDocHtml(data.agenda) !== sanitizeDocHtml(text)) {
				recordSeenBlocks(data.agenda);
				if (!agendaEditor?.isFocused()) agendaOverride = data.agenda;
			}
		}
		return res.ok;
	}

	async function flushSave() {
		if (saveTimer) (clearTimeout(saveTimer), (saveTimer = null));
		const text = pendingText;
		if (text === null) return;
		pendingText = null;
		saveStatus = 'saving';
		try {
			if (await persistAgendaText(text)) markSaved();
			else saveStatus = 'error';
		} catch { saveStatus = 'error'; }
	}

	function handleDocChange(next: string, immediate = false) {
		lastLocalEditAt = Date.now();
		agendaOverride = next;
		pendingText = next;
		if (saveTimer) (clearTimeout(saveTimer), (saveTimer = null));
		if (immediate) flushSave();
		else ((saveStatus = 'saving'), (saveTimer = setTimeout(flushSave, 600)));
	}

	const canEditUpdate = (memberId: number) => canEditUpdates || (!ended && memberId === viewerId);

	async function persistUpdate(memberId: number, body: string) {
		saveStatus = 'saving';
		try {
			const fd = new FormData();
			fd.set('body', body);
			if (memberId > 0 && memberId !== viewerId) fd.set('member_id', String(memberId));
			const res = await fetch(`/meetings/${m.id}/update`, { method: 'POST', body: fd, headers: { accept: 'application/json' } });
			res.ok ? markSaved() : (saveStatus = 'error');
		} catch { saveStatus = 'error'; }
	}

	function handleUpdateChange(memberId: number, nextBody: string, immediate = false) {
		const cur = displayedUpdates.slice(), idx = cur.findIndex((u) => u.member_id === memberId);
		if (idx !== -1) cur[idx] = { ...cur[idx], body: nextBody };
		else if (nextBody.trim()) cur.push({ member_id: memberId, name: roster.find((r) => r.id === memberId)?.name ?? actionPeople.find((p) => p.id === memberId)?.name ?? 'Member', body: nextBody });
		updatesOverride = cur;
		const prev = updateTimers.get(memberId);
		if (prev) clearTimeout(prev);
		if (immediate) (updateTimers.delete(memberId), persistUpdate(memberId, nextBody));
		else ((saveStatus = 'saving'), updateTimers.set(memberId, setTimeout(() => (updateTimers.delete(memberId), persistUpdate(memberId, nextBody)), 600)));
	}

	async function addNoteToUpdate(memberId: number, inPresent: boolean) {
		if (inPresent && !presentAddedIds.includes(memberId)) ((presentAddedIds = [...presentAddedIds, memberId]), await tick());
		updateEditors[memberId]?.addNote();
	}

	const startUpdatesTimer = (mins: number) => ((updatesTimerMenu = false), liveBar?.startTimer(Math.max(1, Math.min(180, Math.round(mins) || 3)), 'Written updates'));

	function clubClock(now = new Date()) {
		const s = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(now);
		const [date, hms = '00:00:00'] = s.split(/,?\s+/);
		return { date, time: hms.slice(0, 5), seconds: Number(hms.slice(6, 8)) || 0 };
	}

	function hasStartedNow(now = new Date()) {
		if (started) return true;
		const { date, time } = clubClock(now);
		return date > m.date || (date === m.date && (!m.time || time >= m.time));
	}

	export const flushBeforeExit = () => flushSave();

	onMount(() => {
		const nowStarted = hasStartedNow();
		mode = nowStarted ? 'during' : 'before';
		if (location.hash === '#write-update' || location.hash === '#updates') {
			updatesOpen = true;
			if (location.hash === '#write-update' && mayWriteUpdate && !displayedUpdates.some((u) => u.member_id === viewerId)) {
				updatesOverride = [...displayedUpdates, { member_id: viewerId, name: actionPeople.find((p) => p.id === viewerId)?.name ?? 'You', body: '' }];
			}
		}
		let timer: ReturnType<typeof setTimeout> | null = null;
		const check = () => (hasStartedNow() ? (mode = 'during') : (timer = setTimeout(check, (60 - clubClock().seconds) * 1000 + 50)));
		if (!nowStarted) check();
		return () => { if (timer) clearTimeout(timer); flushSave(); };
	});
</script>

{#if updateCards.length}
	{@const shownSet = new Set(presentAddedIds)}
	{@const shownUpdates = presenting ? updateCards.filter((u) => shownSet.has(u.member_id) || u.body.trim().length > 0) : updateCards}
	{@const missingUpdates = presenting ? updateCards.filter((u) => !shownSet.has(u.member_id) && !u.body.trim()) : []}
	{#snippet updatesSection()}
		<details class="agenda-updates" class:present-updates={presenting} id={presenting ? undefined : 'updates'} bind:open={updatesOpen}>
			<summary class="agenda-updates-summary" id={presenting ? undefined : 'write-update'}>
				<span class="agenda-updates-title">Written updates</span>
				<span class="updates-count">{submittedCount}/{updateCards.length} submitted</span>
				{#if hasUpdatesTimer && liveTimerState}
					<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
					<span class="upd-timer-pill" class:is-warn={updatesTimerWarn} class:is-expired={updatesTimerExpired} onclick={(e) => (e.preventDefault(), e.stopPropagation())}>
						<span class="upd-timer-clock">{formatCountdown(liveRemainingSec)}</span>
						{#if updatesTimerExpired}<span class="upd-timer-up">UP</span>{/if}
						{#if canManageLive}
							{#if liveTimerState.running}<button type="button" class="upd-tctl" title="Pause" onclick={() => liveBar?.pauseTimer()}>⏸</button>
							{:else if liveRemainingSec > 0}<button type="button" class="upd-tctl" title="Resume" onclick={() => liveBar?.resumeTimer()}>▶</button>{/if}
							<button type="button" class="upd-tctl" title="Add 1 minute" onclick={() => liveBar?.addMinute()}>+1m</button>
							<button type="button" class="upd-tctl" title="Stop timer" onclick={() => liveBar?.clearTimer()}>×</button>
						{/if}
					</span>
				{:else if canManageLive}
					<button type="button" class="upd-timer-btn" onclick={(e) => (e.preventDefault(), e.stopPropagation(), (updatesTimerMenu = !updatesTimerMenu))}>Timer</button>
				{/if}
			</summary>
			{#if updatesTimerMenu && canManageLive}
				<form class="upd-timer-bar" onsubmit={(e) => (e.preventDefault(), startUpdatesTimer(updatesTimerMin))}>
					<span class="hint">Written updates timer:</span>
					{#each [2, 3, 5, 10] as mins}<button type="button" class="btn small" onclick={() => startUpdatesTimer(mins)}>{mins}m</button>{/each}
					<input type="number" min="1" max="180" bind:value={updatesTimerMin} aria-label="Minutes" />
					<span class="hint">min</span>
					<button type="submit" class="btn small primary">Start</button>
					<button type="button" class="btn small ghost" onclick={() => (updatesTimerMenu = false)}>Cancel</button>
				</form>
			{/if}
			{#if shownUpdates.length}
				<div class="agenda-updates-list">
					{#each shownUpdates as u (u.member_id)}
						<div class="agenda-update-item">
							<div class="update-item-head">
								<p class="update-who"><a href="/people/{u.member_id}" target="_blank" rel="noopener noreferrer">{u.name}</a></p>
								{#if canEditUpdate(u.member_id)}<button type="button" class="btn small ghost add-note-btn" onclick={() => addNoteToUpdate(u.member_id, presenting)}>+ Add note</button>{/if}
							</div>
							<AgendaDocEditor bind:this={updateEditors[u.member_id]} value={u.body} {mode} meetingId={m.id} meetingTitle={m.title} teamId={m.team_id} canCreateAction={canEditUpdates} {actionPeople} {defaultDue} inPresent={presenting} {presentSize} readOnly={!canEditUpdate(u.member_id)} showToolbar={false} compact={true} placeholder={presenting ? `Add notes for ${u.name}…` : 'Write your update…'} onChange={(next, immediate) => handleUpdateChange(u.member_id, next, immediate)} onActionCreated={() => invalidateAll().catch(() => {})} />
						</div>
					{/each}
				</div>
			{/if}
			{#if missingUpdates.length && canEditUpdates}
				<details class="present-missing-updates" open>
					<summary class="present-missing-summary">Not submitted yet ({missingUpdates.length})</summary>
					<div class="present-missing-list">
						{#each missingUpdates as u (u.member_id)}
							<div class="present-missing-row">
								<a href="/people/{u.member_id}" target="_blank" rel="noopener noreferrer">{u.name}</a>
								<button type="button" class="btn small ghost add-note-btn" onclick={() => addNoteToUpdate(u.member_id, true)}>+ Add note</button>
							</div>
						{/each}
					</div>
				</details>
			{/if}
		</details>
	{/snippet}
	{@render mainDoc(updatesSection)}
{:else}
	{@render mainDoc(null)}
{/if}

{#snippet mainDoc(updatesEl: Snippet | null)}
	<section class="card stack meeting-doc meeting-before-card" class:is-during-mode={mode === 'during'} class:is-present-doc={presenting} style={presenting ? `--present-size: ${presentSize}rem;` : undefined} aria-label="Agenda and meeting notes" id="agenda">
		<div class="agenda-heading">
			<div class="agenda-title-group">
				<h2 class="section-title" style="margin:0;">Agenda &amp; notes</h2>
				{#if saveStatus === 'saving'}<span class="save-pill">Saving…</span>
				{:else if saveStatus === 'saved'}<span class="save-pill">Saved {savedAt}</span>
				{:else if saveStatus === 'error'}<button type="button" class="save-pill save-pill-err" onclick={flushSave}>Retry save</button>{/if}
			</div>
			<div class="agenda-controls">
				{#if presenting && canManageLive}
					<button type="button" class="btn small ghost" onmousedown={(e) => e.preventDefault()} onclick={() => agendaEditor?.openInlineComposer('ask')}>+ Ask</button>
					<button type="button" class="btn small ghost" onmousedown={(e) => e.preventDefault()} onclick={() => agendaEditor?.openInlineComposer('decision')}>+ Decision</button>
				{/if}
				<div class="seg mode-toggle" role="group" aria-label="Writing mode">
					<button type="button" class:active={mode === 'before'} aria-pressed={mode === 'before'} onclick={() => (mode = 'before')}>Agenda</button>
					<button type="button" class:active={mode === 'during'} class:during-btn={mode === 'during'} aria-pressed={mode === 'during'} onclick={() => (mode = 'during')}>Notes</button>
				</div>
				{#if !presenting}
					<button type="button" class="btn small ghost" onclick={() => { presentAddedIds = updateCards.filter((u) => u.body.trim()).map((u) => u.member_id); updatesOpen = presentAddedIds.length > 0 || canEditUpdates; presenting = true; }}>Present</button>
				{/if}
			</div>
		</div>

		{@render updatesEl?.()}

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
			{liveBlockStore}
			onRemoveBlock={(key) => removedBlockKeys.add(key)}
			onChange={handleDocChange}
			onSaveNow={flushSave}
			onActionCreated={() => invalidateAll().catch(() => {})}
			onStartVote={(prompt) => agendaEditor?.openInlineComposer('decision', prompt)}
			onStartInput={(prompt) => agendaEditor?.openInlineComposer('ask', prompt)}
			onStartTimer={(label) => liveBar?.openTimerLauncher(label)}
			onActiveItemVisibilityChange={(visible) => (activeTimerVisibleInAgenda = visible)}
		/>

		{#if liveState}
			<MeetingLiveBar bind:this={liveBar} meetingId={m.id} initialState={liveState} inPresent={presenting} {activeTimerVisibleInAgenda} onLiveStateChange={(st) => { mergeLiveSnapshot(st.snap); liveTimerState = st.timer; liveRemainingSec = st.remainingSec; canManageLive = st.canManage; }} />
		{/if}

		{@render children?.()}
	</section>
{/snippet}

<style>
	.agenda-title-group, .agenda-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.save-pill { font-size: 0.76rem; color: var(--muted); background: transparent; border: 0; padding: 0; }
	.save-pill-err { color: var(--bad, #f87171); cursor: pointer; text-decoration: underline; }
	.mode-toggle { display: inline-flex; padding: 2px; gap: 2px; }
	.mode-toggle button { border: 0; background: transparent; color: var(--muted); font: 600 0.78rem/1.2 var(--sans); padding: 5px 10px; border-radius: 7px; cursor: pointer; }
	.mode-toggle button.active { background: var(--raised); color: var(--fg); }
	.mode-toggle button.during-btn { background: color-mix(in srgb, var(--blue) 22%, var(--surface)); color: var(--blue); }
	.is-during-mode { border-color: color-mix(in srgb, var(--blue) 32%, var(--line)); }
	.is-present-doc { border: 0; background: transparent; padding: 0; box-shadow: none; }
	.agenda-updates { display: flex; flex-direction: column; gap: 10px; margin: 2px 0 10px; padding-bottom: 14px; border-bottom: 1px solid var(--line); }
	.present-updates { margin: 0 0 22px; padding-bottom: 20px; }
	.agenda-updates-summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; list-style: none; user-select: none; }
	.agenda-updates-summary::-webkit-details-marker { display: none; }
	.agenda-updates-summary::after { content: '▸'; font-size: 0.8rem; color: var(--muted); transition: transform 0.14s ease; }
	.agenda-updates[open] > .agenda-updates-summary::after { transform: rotate(90deg); }
	.updates-count { margin-left: auto; margin-right: 6px; font-size: 0.78rem; color: var(--muted); }
	.agenda-updates-title { font-size: 0.8rem; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
	.agenda-updates-list { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; }
	.agenda-update-item { padding: 10px 14px; border-radius: 10px; background: color-mix(in srgb, var(--surface-2) 75%, var(--bg)); border: 1px solid var(--line); }
	.update-item-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
	.update-who { margin: 0; font-weight: 600; }
	.add-note-btn { font-size: 0.78rem; color: var(--blue, #60a5fa); padding: 2px 8px; min-height: 26px; opacity: 0.85; }
	.add-note-btn:hover { opacity: 1; background: color-mix(in srgb, var(--blue, #60a5fa) 14%, transparent); }
	.present-missing-updates { margin-top: 12px; }
	.present-missing-summary { cursor: pointer; font-size: 0.85rem; color: var(--muted); user-select: none; padding: 4px 0; }
	.present-missing-list { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
	.present-missing-row { display: inline-flex; align-items: center; gap: 8px; padding: 4px 8px 4px 12px; border-radius: 999px; border: 1px solid var(--line); background: color-mix(in srgb, var(--surface-2) 70%, var(--bg)); font-size: 0.85rem; }
	.upd-timer-btn { display: inline-flex; align-items: center; height: 24px; padding: 0 8px; border-radius: 999px; border: 1px solid var(--line); background: transparent; color: var(--muted); font: 600 0.74rem/1 var(--sans); cursor: pointer; }
	.upd-timer-pill { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 7px 0 9px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 55%, var(--line)); background: color-mix(in srgb, var(--blue, #60a5fa) 14%, var(--surface)); }
	.upd-timer-pill.is-warn { border-color: color-mix(in srgb, #f59e0b 65%, var(--line)); background: color-mix(in srgb, #f59e0b 16%, var(--surface)); }
	.upd-timer-pill.is-expired { border-color: color-mix(in srgb, var(--accent) 75%, var(--line)); background: color-mix(in srgb, var(--accent) 20%, var(--surface)); }
	.upd-timer-clock { font: 750 0.8rem/1 var(--mono); font-variant-numeric: tabular-nums; }
	.upd-timer-pill.is-warn .upd-timer-clock { color: #fbbf24; }
	.upd-timer-pill.is-expired .upd-timer-clock, .upd-timer-up { color: #fda4af; }
	.upd-timer-up { font: 800 0.64rem/1 var(--sans); }
	.upd-tctl { border: 0; background: color-mix(in srgb, var(--fg) 10%, transparent); color: var(--fg); font: 600 0.7rem/1 var(--sans); height: 19px; padding: 0 5px; border-radius: 999px; cursor: pointer; }
	.upd-timer-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface-2); }
	.upd-timer-bar input { width: 56px; height: 28px; padding: 0 6px; border-radius: 6px; border: 1px solid var(--line); background: var(--bg); color: var(--fg); font: 600 0.8rem/1 var(--mono); }
</style>
