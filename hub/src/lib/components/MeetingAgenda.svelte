<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { growToFit } from '$lib/actions.js';
	import { formatDate, formatTimeRange } from '$lib/dates';
	import type { Content, Revision } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';
	import AgendaDocEditor from './AgendaDocEditor.svelte';
	import Markdown from './Markdown.svelte';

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
		actionPeople = [],
		defaultDue = '',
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
		actionPeople?: { id: number; name: string }[];
		defaultDue?: string;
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
		const parts: string[] = [];
		if (m.agenda.trim()) parts.push(m.agenda.trim());
		const legacy = content.agenda.filter((a) => !a.removed);
		if (legacy.length) {
			const lines = legacy.map((item) => {
				const dur = item.duration_minutes > 0 ? ` (~${item.duration_minutes} min)` : '';
				const note = item.body?.trim() ? `\n  - ${item.body.trim().replace(/\n/g, '\n  ')}` : '';
				return `- **${item.title}**${dur}${note}`;
			});
			parts.push(lines.join('\n'));
		}
		const noteParts: string[] = [];
		if (m.notes.trim()) noteParts.push(m.notes.trim());
		const latest = new Map<string, Revision>();
		for (const r of revisions) latest.set(r.entry_id, r);
		for (const r of latest.values()) {
			if (r.body.trim()) noteParts.push(r.body.trim());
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

	let presenting = $state(false);
	let presentDirty = $state(false);
	let presentSize = $state(1.35);
	let mode = $state<'before' | 'during'>('before');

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

	// Inline editing / during-meeting note-taking for written updates.
	const myUpdate = $derived(displayedUpdates.find((u) => u.member_id === viewerId));
	let editingUpdateId = $state<number | null>(null);
	let updateDraft = $state('');
	let updateSaving = $state(false);
	let updateError = $state('');
	let updateEditorEl: HTMLTextAreaElement | null = $state(null);

	function canEditUpdate(memberId: number) {
		return canEditUpdates || (!ended && memberId === viewerId);
	}

	function startEditUpdate(memberId: number, currentBody: string, appendNote = false) {
		editingUpdateId = memberId;
		updateError = '';
		if (appendNote) {
			const trimmed = currentBody.trimEnd();
			updateDraft = trimmed ? (trimmed.endsWith('>') ? trimmed + ' ' : trimmed + '\n> ') : '> ';
		} else {
			updateDraft = currentBody;
		}
		tick().then(() => {
			if (!updateEditorEl) return;
			updateEditorEl.focus();
			if (appendNote) {
				const end = updateDraft.length;
				updateEditorEl.selectionStart = updateEditorEl.selectionEnd = end;
			}
		});
	}

	function cancelEditUpdate() {
		editingUpdateId = null;
		updateError = '';
	}

	async function saveUpdate(memberId: number, e?: SubmitEvent) {
		e?.preventDefault();
		if (updateSaving) return;
		updateSaving = true;
		updateError = '';
		try {
			const fd = new FormData();
			fd.set('body', updateDraft);
			if (memberId > 0 && memberId !== viewerId) fd.set('member_id', String(memberId));
			const res = await fetch(`/meetings/${m.id}/update`, {
				method: 'POST',
				body: fd,
				headers: { accept: 'application/json' }
			});
			if (!res.ok) {
				updateError = 'Could not save update. Try again.';
				return;
			}
			const trimmed = updateDraft.trim();
			const targetId = memberId > 0 ? memberId : viewerId;
			const current = displayedUpdates.slice();
			const idx = current.findIndex((u) => u.member_id === targetId);
			if (!trimmed) {
				if (idx !== -1) current.splice(idx, 1);
			} else if (idx !== -1) {
				current[idx] = { ...current[idx], body: trimmed };
			} else {
				const personName = actionPeople.find((p) => p.id === targetId)?.name ?? 'You';
				current.push({ member_id: targetId, name: personName, body: trimmed });
			}
			updatesOverride = current;
			editingUpdateId = null;
			saveStatus = 'saved';
			savedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
			if (presenting) presentDirty = true;
			else invalidateAll().catch(() => {});
		} catch {
			updateError = 'Could not save update. Try again.';
		} finally {
			updateSaving = false;
		}
	}

	function handleUpdateKeydown(e: KeyboardEvent, memberId: number) {
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
			e.preventDefault();
			saveUpdate(memberId);
			return;
		}
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			cancelEditUpdate();
			return;
		}
		if (mode !== 'during') return;
		const el = e.currentTarget as HTMLTextAreaElement;
		const start = el.selectionStart;
		const end = el.selectionEnd;
		if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
			e.preventDefault();
			const before = updateDraft.slice(0, start);
			const after = updateDraft.slice(end);
			const lineStart = before.lastIndexOf('\n') + 1;
			if (before.slice(lineStart).trim() === '>') {
				updateDraft = updateDraft.slice(0, lineStart) + '\n' + after;
				tick().then(() => (el.selectionStart = el.selectionEnd = lineStart + 1));
				return;
			}
			const insert = '\n> ';
			updateDraft = before + insert + after;
			tick().then(() => (el.selectionStart = el.selectionEnd = start + insert.length));
		}
	}

	function startPresent() {
		presenting = true;
		document.documentElement.requestFullscreen?.().catch(() => {});
	}

	function stopPresent() {
		flushSave();
		presenting = false;
		if (document.fullscreenElement) {
			document.exitFullscreen?.().catch(() => {});
		}
		if (presentDirty) {
			presentDirty = false;
			invalidateAll().catch(() => {});
		}
	}

	function onPresentKey(e: KeyboardEvent) {
		if (!presenting) return;
		const tag = (e.target as HTMLElement | null)?.tagName;
		const inInput = tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT';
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

		if (location.hash === '#write-update' && mayWriteUpdate && !myUpdate) {
			editingUpdateId = -1;
			updateDraft = '';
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

{#snippet writtenUpdatesBlock(inPresent: boolean)}
	{#if displayedUpdates.length > 0 || (mayWriteUpdate && !inPresent)}
		<div class="agenda-updates" class:present-updates={inPresent} id={inPresent ? undefined : 'updates'}>
			<div class="agenda-updates-head" id={inPresent ? undefined : 'write-update'}>
				<h3 class="agenda-updates-title">Written updates</h3>
				{#if !inPresent && mayWriteUpdate && !myUpdate && editingUpdateId !== -1}
					<button
						type="button"
						class="link-btn small"
						onclick={() => {
							editingUpdateId = -1;
							updateDraft = '';
							updateError = '';
							tick().then(() => updateEditorEl?.focus());
						}}
					>
						+ Add your update
					</button>
				{/if}
			</div>
			{#if !inPresent && editingUpdateId === -1}
				<form class="agenda-update-item stack" onsubmit={(e) => saveUpdate(viewerId, e)}>
					<p class="update-who">Your update</p>
					{#if updateError}<p class="bad" role="alert" style="margin: 0;">{updateError}</p>{/if}
					<textarea
						bind:this={updateEditorEl}
						rows={3}
						maxlength={2000}
						placeholder="What you've actually done since last time, and your blockers."
						bind:value={updateDraft}
						onkeydown={(e) => handleUpdateKeydown(e, viewerId)}
						use:growToFit={updateDraft}
					></textarea>
					<div class="row">
						<button class="btn small primary" disabled={updateSaving}>{updateSaving ? 'Saving…' : 'Save update'}</button>
						<button type="button" class="btn small ghost" disabled={updateSaving} onclick={cancelEditUpdate}>Cancel</button>
					</div>
				</form>
			{/if}
			{#each displayedUpdates as u (u.member_id)}
				<div class="agenda-update-item">
					<div class="update-item-head">
						<p class="update-who">
							{#if inPresent}{u.name}{:else}<a href="/people/{u.member_id}">{u.name}</a>{/if}
						</p>
						{#if canEditUpdate(u.member_id) && editingUpdateId !== u.member_id}
							<div class="update-item-actions">
								{#if mode === 'during'}
									<button
										type="button"
										class="btn small ghost during-edit-btn"
										onclick={() => startEditUpdate(u.member_id, u.body, true)}
									>
										+ Add note
									</button>
								{/if}
								<button type="button" class="link-btn small" onclick={() => startEditUpdate(u.member_id, u.body, false)}>
									Edit
								</button>
							</div>
						{/if}
					</div>
					{#if editingUpdateId === u.member_id}
						<form class="stack update-edit-form" onsubmit={(e) => saveUpdate(u.member_id, e)}>
							{#if updateError}<p class="bad" role="alert" style="margin: 0;">{updateError}</p>{/if}
							<textarea
								bind:this={updateEditorEl}
								class:during-textarea={mode === 'during'}
								class:present-update-textarea={inPresent}
								rows={Math.min(16, Math.max(3, updateDraft.split('\n').length + 1))}
								maxlength={2000}
								bind:value={updateDraft}
								onkeydown={(e) => handleUpdateKeydown(e, u.member_id)}
								use:growToFit={updateDraft}
							></textarea>
							<div class="row update-edit-actions">
								<button class="btn small primary" disabled={updateSaving}>{updateSaving ? 'Saving…' : 'Save'}</button>
								<button type="button" class="btn small ghost" disabled={updateSaving} onclick={cancelEditUpdate}>Cancel</button>
								<span class="hint" style="margin: 0; font-size: 0.78rem;">
									{mode === 'during' ? 'Lines starting with > style as blue notes. Cmd/Ctrl+S to save.' : 'Clear and save to remove.'}
								</span>
							</div>
						</form>
					{:else}
						<Markdown text={u.body} />
					{/if}
				</div>
			{/each}
		</div>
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
			<div class="seg mode-toggle" role="group" aria-label="Editing mode">
				<button type="button" class:active={mode === 'before'} aria-pressed={mode === 'before'} onclick={() => (mode = 'before')}>Before</button>
				<button type="button" class:active={mode === 'during'} class:during-btn={mode === 'during'} aria-pressed={mode === 'during'} onclick={() => (mode = 'during')}>During</button>
			</div>
			<button type="button" class="btn small ghost" onclick={startPresent} title="Present agenda fullscreen">Present</button>
		</div>
	</div>
	{@render writtenUpdatesBlock(false)}
	{#if !presenting}
		<AgendaDocEditor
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
		/>
	{/if}
	{@render children?.()}
</section>

<svelte:window onkeydown={onPresentKey} />

{#if presenting}
	<div class="present-overlay" role="dialog" aria-modal="true" aria-label="Agenda presentation">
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
				<div class="seg mode-toggle" role="group" aria-label="Presentation editing mode">
					<button type="button" class:active={mode === 'before'} aria-pressed={mode === 'before'} onclick={() => (mode = 'before')}>Before</button>
					<button type="button" class:active={mode === 'during'} class:during-btn={mode === 'during'} aria-pressed={mode === 'during'} onclick={() => (mode = 'during')}>During</button>
				</div>
				<button type="button" class="btn small ghost" onclick={() => (presentSize = Math.max(1.0, Number((presentSize - 0.15).toFixed(2))))} aria-label="Smaller text">A−</button>
				<button type="button" class="btn small ghost" onclick={() => (presentSize = Math.min(2.2, Number((presentSize + 0.15).toFixed(2))))} aria-label="Larger text">A+</button>
				<button type="button" class="btn small" onclick={stopPresent}>Exit</button>
			</div>
		</header>
		<div class="present-body" style="--present-size: {presentSize}rem;">
			{@render writtenUpdatesBlock(true)}
			<AgendaDocEditor
				value={displayedAgenda}
				{mode}
				meetingId={m.id}
				meetingTitle={m.title}
				teamId={m.team_id}
				canCreateAction={canEditUpdates}
				{actionPeople}
				{defaultDue}
				inPresent={true}
				onChange={handleDocChange}
				onSaveNow={flushSave}
				onActionCreated={() => { presentDirty = true; }}
			/>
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
	.agenda-updates {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-bottom: 14px;
		border-bottom: 1px solid var(--line);
	}
	.agenda-updates-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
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
		margin-bottom: 24px;
		padding-bottom: 24px;
	}
</style>
