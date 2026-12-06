<script lang="ts">
	import { flushSync, onMount, tick, type Snippet } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { extractAgendaTimeboxes, type MeetingLiveSnapshot } from '$lib/agenda-timeboxes';
	import { formatDate, formatTimeRange } from '$lib/dates';
	import { isRichHtml, toEditorHtml } from '$lib/doc-html';
	import type { Content, Revision } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';
	import AgendaDocEditor from './AgendaDocEditor.svelte';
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
		roster?: { id: number; name: string }[];
		actionPeople?: { id: number; name: string }[];
		defaultDue?: string;
		liveState?: MeetingLiveSnapshot;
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
	// For meetings that request written updates, include every expected roster member (blank until they write).
	const updateCards = $derived.by(() => {
		const byId = new Map(displayedUpdates.map((u) => [u.member_id, u]));
		const out: { member_id: number; name: string; body: string }[] = [...displayedUpdates];
		if (requestsUpdates) {
			for (const r of roster) {
				if (byId.has(r.id)) continue;
				if (r.id === m.host_id || r.id === m.cohost_id) continue;
				out.push({ member_id: r.id, name: r.name, body: '' });
			}
		}
		return out;
	});

	const submittedUpdateCount = $derived(updateCards.filter((u) => u.body.trim().length > 0).length);
	let updatesOpen = $state(false);
	let presenting = $state(false);
	let presentOverlayEl = $state<HTMLDivElement | null>(null);
	let presentDirty = $state(false);
	let presentSize = $state(1.35);
	let mode = $state<'before' | 'during'>('before');
	let presentAddedUpdateIds = $state<number[]>([]);
	let inlineUpdateEditors: Record<number, AgendaDocEditor | null> = {};
	let presentUpdateEditors: Record<number, AgendaDocEditor | null> = {};
	let inlineAgendaEditor = $state<AgendaDocEditor | null>(null);
	let presentAgendaEditor = $state<AgendaDocEditor | null>(null);
	let inlineLiveBar = $state<MeetingLiveBar | null>(null);
	let presentLiveBar = $state<MeetingLiveBar | null>(null);
	const agendaTimeboxes = $derived(extractAgendaTimeboxes(displayedAgenda));

	function insertLiveNotes(html: string) {
		const target = presenting ? presentAgendaEditor : inlineAgendaEditor;
		if (target) {
			target.appendHtml(html);
		} else {
			handleDocChange(`${displayedAgenda}${html}`, true);
		}
	}

	function launchLiveRound(kind: 'input' | 'vote', prompt: string) {
		(presenting ? presentLiveBar : inlineLiveBar)?.openRoundLauncher(kind, prompt);
	}

	function launchLiveTimer(label: string) {
		(presenting ? presentLiveBar : inlineLiveBar)?.openTimerLauncher(label);
	}

	async function addNoteToUpdate(memberId: number, inPresent: boolean) {
		if (inPresent && !presentAddedUpdateIds.includes(memberId)) {
			presentAddedUpdateIds = [...presentAddedUpdateIds, memberId];
			await tick();
		}
		const target = inPresent ? presentUpdateEditors[memberId] : inlineUpdateEditors[memberId];
		target?.addNote();
	}

	// Auto-save state (Google Docs style)
	let saveStatus = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
	let savedAt = $state('');
	let saveTimer: ReturnType<typeof setTimeout> | null = null;
	let pendingText: string | null = null;

	async function persistAgendaText(text: string): Promise<boolean> {
		const fd = new FormData();
		fd.set('agenda', text);
		fd.set('unified_notes', '1');
		const res = await fetch(`/meetings/${m.id}/agenda`, {
			method: 'POST',
			body: fd,
			headers: { accept: 'application/json' }
		});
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
			savedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
			if (presenting) presentDirty = true;
		} catch {
			saveStatus = 'error';
		}
	}

	function handleDocChange(nextMarkdown: string, immediate = false) {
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
			savedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
			if (presenting) presentDirty = true;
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

	function isFullscreen(): boolean {
		const doc = document as Document & { webkitFullscreenElement?: Element | null };
		return !!(doc.fullscreenElement || doc.webkitFullscreenElement);
	}

	function startPresent() {
		// Synchronously mount the presentation container inside the click gesture so Safari accepts element fullscreen directly on it.
		flushSync(() => {
			presentAddedUpdateIds = updateCards.filter((u) => u.body.trim().length > 0).map((u) => u.member_id);
			presenting = true;
		});
		const target = (presentOverlayEl ?? document.documentElement) as HTMLElement & {
			webkitRequestFullscreen?: () => Promise<void> | void;
			webkitRequestFullScreen?: () => Promise<void> | void;
		};
		try {
			if (typeof target.requestFullscreen === 'function') {
				Promise.resolve(target.requestFullscreen()).catch(() => {
					try {
						target.webkitRequestFullscreen?.();
					} catch {
						// Fallback overlay still works if fullscreen is blocked.
					}
				});
			} else if (typeof target.webkitRequestFullscreen === 'function') {
				target.webkitRequestFullscreen();
			} else if (typeof target.webkitRequestFullScreen === 'function') {
				target.webkitRequestFullScreen();
			}
		} catch {
			// Fallback overlay still works if fullscreen is blocked.
		}
	}

	function stopPresent() {
		flushSave();
		presenting = false;
		const doc = document as Document & { webkitExitFullscreen?: () => Promise<void> | void };
		if (doc.fullscreenElement) {
			doc.exitFullscreen?.().catch(() => {});
		} else if (doc.webkitFullscreenElement) {
			doc.webkitExitFullscreen?.();
		}
		if (presentDirty) {
			presentDirty = false;
			invalidateAll().catch(() => {});
		}
	}

	function onPresentKey(e: KeyboardEvent) {
		if (!presenting) return;
		const target = e.target as HTMLElement | null;
		const tag = target?.tagName;
		const inInput =
			tag === 'TEXTAREA' ||
			tag === 'INPUT' ||
			tag === 'SELECT' ||
			!!target?.isContentEditable ||
			!!target?.closest('[contenteditable="true"]');
		if (e.key === 'Escape' && !inInput) {
			stopPresent();
			return;
		}
		if (inInput) return;
		if (e.key === '+' || e.key === '=') presentSize = Math.min(2.2, Number((presentSize + 0.15).toFixed(2)));
		else if (e.key === '-') presentSize = Math.max(1.0, Number((presentSize - 0.15).toFixed(2)));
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

		const onFsChange = () => {
			if (presenting && !isFullscreen()) {
				stopPresent();
			}
		};
		document.addEventListener('fullscreenchange', onFsChange);
		document.addEventListener('webkitfullscreenchange', onFsChange);

		return () => {
			if (timer) clearTimeout(timer);
			document.removeEventListener('fullscreenchange', onFsChange);
			document.removeEventListener('webkitfullscreenchange', onFsChange);
			flushSave();
		};
	});
</script>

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
				</summary>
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
									bind:this={presentUpdateEditors[u.member_id]}
									value={u.body}
									{mode}
									meetingId={m.id}
									meetingTitle={m.title}
									teamId={m.team_id}
									canCreateAction={canEditUpdates}
									{actionPeople}
									{defaultDue}
									{inPresent}
									readOnly={!canEditUpdate(u.member_id)}
									showToolbar={false}
									compact={true}
									placeholder="Add notes for {u.name}…"
									onChange={(next, immediate) => handleUpdateChange(u.member_id, next, immediate)}
									onActionCreated={() => {
										presentDirty = true;
									}}
								/>
							</div>
						{/each}
					</div>
				{/if}
				{#if missingUpdates.length > 0 && canEditUpdates}
					<details class="present-missing-updates" open={shownUpdates.length === 0}>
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
				</summary>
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
								bind:this={inlineUpdateEditors[u.member_id]}
								value={u.body}
								{mode}
								meetingId={m.id}
								meetingTitle={m.title}
								teamId={m.team_id}
								canCreateAction={canEditUpdates}
								{actionPeople}
								{defaultDue}
								{inPresent}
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

<section class="card stack meeting-doc meeting-before-card" class:is-during-mode={mode === 'during'} aria-label="Agenda and meeting notes" id="agenda">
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
			<div class="seg mode-toggle" role="group" aria-label="What you’re writing">
				<button type="button" class:active={mode === 'before'} aria-pressed={mode === 'before'} onclick={() => (mode = 'before')}>Agenda</button>
				<button type="button" class:active={mode === 'during'} class:during-btn={mode === 'during'} aria-pressed={mode === 'during'} onclick={() => (mode = 'during')}>Notes</button>
			</div>
			<button type="button" class="btn small ghost" onclick={startPresent} title="Present agenda fullscreen">Present</button>
		</div>
	</div>
	{#if !presenting}
		{#if liveState}
			<MeetingLiveBar
				bind:this={inlineLiveBar}
				meetingId={m.id}
				initialState={liveState}
				timeboxes={agendaTimeboxes}
				rosterCount={roster.length}
				inPresent={false}
				onInsertNotes={insertLiveNotes}
			/>
		{/if}
		<AgendaDocEditor
			bind:this={inlineAgendaEditor}
			value={displayedAgenda}
			{mode}
			meetingId={m.id}
			meetingTitle={m.title}
			teamId={m.team_id}
			canCreateAction={canEditUpdates}
			{actionPeople}
			{defaultDue}
			inPresent={false}
			onChange={handleDocChange}
			onSaveNow={flushSave}
			onActionCreated={() => invalidateAll().catch(() => {})}
			onStartVote={(prompt) => launchLiveRound('vote', prompt)}
			onStartInput={(prompt) => launchLiveRound('input', prompt)}
			onStartTimer={(label) => launchLiveTimer(label)}
		/>
	{/if}
	{@render writtenUpdatesBlock(false)}
	{@render children?.()}
</section>

<svelte:window onkeydown={onPresentKey} />

{#if presenting}
	<div class="present-overlay" bind:this={presentOverlayEl} role="dialog" aria-modal="true" aria-label="Agenda presentation">
		<header class="present-bar">
			<div class="present-meta">
				<strong>{m.title}</strong>
				<span class="muted">
					{formatDate(m.date)}{#if m.time}{`, ${formatTimeRange(m.time, m.end_time)}`}{/if}{#if m.location}{` · ${m.location}`}{/if}
				</span>
				{#if saveStatus === 'saving'}
					<span class="save-pill">Saving…</span>
				{:else if saveStatus === 'saved'}
					<span class="save-pill">Saved {savedAt}</span>
				{:else if saveStatus === 'error'}
					<button type="button" class="save-pill save-pill-err" onclick={flushSave}>Retry save</button>
				{/if}
			</div>
			<div class="present-controls">
				<div class="seg mode-toggle" role="group" aria-label="What you’re writing">
					<button type="button" class:active={mode === 'before'} aria-pressed={mode === 'before'} onclick={() => (mode = 'before')}>Agenda</button>
					<button type="button" class:active={mode === 'during'} class:during-btn={mode === 'during'} aria-pressed={mode === 'during'} onclick={() => (mode = 'during')}>Notes</button>
				</div>
				<button type="button" class="btn small ghost" onclick={() => (presentSize = Math.max(1.0, Number((presentSize - 0.15).toFixed(2))))} aria-label="Smaller text">A−</button>
				<button type="button" class="btn small ghost" onclick={() => (presentSize = Math.min(2.2, Number((presentSize + 0.15).toFixed(2))))} aria-label="Larger text">A+</button>
				<button type="button" class="btn small" onclick={stopPresent}>Exit</button>
			</div>
		</header>
		<div class="present-body" style="--present-size: {presentSize}rem;">
			{#if liveState}
				<div class="present-live-wrap">
					<MeetingLiveBar
						bind:this={presentLiveBar}
						meetingId={m.id}
						initialState={liveState}
						timeboxes={agendaTimeboxes}
						rosterCount={roster.length}
						inPresent={true}
						onInsertNotes={insertLiveNotes}
					/>
				</div>
			{/if}
			<AgendaDocEditor
				bind:this={presentAgendaEditor}
				value={displayedAgenda}
				{mode}
				meetingId={m.id}
				meetingTitle={m.title}
				teamId={m.team_id}
				canCreateAction={canEditUpdates}
				{actionPeople}
				{defaultDue}
				inPresent={true}
				showToolbar={false}
				onChange={handleDocChange}
				onSaveNow={flushSave}
				onActionCreated={() => { presentDirty = true; }}
				onStartVote={(prompt) => launchLiveRound('vote', prompt)}
				onStartInput={(prompt) => launchLiveRound('input', prompt)}
				onStartTimer={(label) => launchLiveTimer(label)}
			/>
			{@render writtenUpdatesBlock(true)}
		</div>
	</div>
{/if}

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
	.during-textarea {
		border-color: color-mix(in srgb, var(--blue) 45%, var(--line));
		background: color-mix(in srgb, var(--blue-surface) 32%, var(--bg));
	}
	.present-overlay {
		position: fixed;
		inset: 0;
		z-index: 9999;
		background: var(--bg);
		color: var(--fg);
		display: flex;
		flex-direction: column;
		overflow-y: auto;
	}
	.present-overlay:fullscreen,
	.present-overlay:-webkit-full-screen {
		width: 100vw;
		height: 100vh;
		max-width: none;
		max-height: none;
		margin: 0;
		padding: 0;
		background: var(--bg);
		overflow-y: auto;
	}
	.present-bar {
		position: sticky;
		top: 0;
		z-index: 2;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px 16px;
		padding: 14px 28px;
		background: color-mix(in srgb, var(--surface) 92%, var(--bg));
		border-bottom: 1px solid var(--line);
	}
	.present-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 6px 14px;
		font-size: 1.05rem;
	}
	.present-controls {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.present-body {
		width: min(1040px, 100%);
		margin: 0 auto;
		padding: 36px 32px 96px;
		font-size: var(--present-size, 1.35rem);
		line-height: 1.65;
	}
	.present-live-wrap {
		margin-bottom: 24px;
		font-size: 1rem;
		line-height: 1.45;
	}
	.agenda-updates {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.agenda-updates-below {
		margin-top: 8px;
		padding-top: 14px;
		border-top: 1px solid var(--line);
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
		margin-top: 28px;
		padding-top: 24px;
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
</style>
