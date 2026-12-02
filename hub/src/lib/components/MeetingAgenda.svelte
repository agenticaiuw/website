<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { growToFit } from '$lib/actions.js';
	import { formatDate, formatTimeRange } from '$lib/dates';
	import { dropDraft, keepDraft, readDraft } from '$lib/drafts';
	import type { Content, Revision } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';
	import Field from './Field.svelte';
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

	// The whole document is edited right here in the card, as one text saved in one go.
	type Kept = { text: string; mode?: 'before' | 'during' };
	const draftKey = $derived(`meeting:${m.id}:agenda-doc`);
	const oldDraftKey = $derived(`meeting:${m.id}:agenda`);
	let editing = $state(false);
	let presenting = $state(false);
	let presentEditing = $state(false);
	let presentSaving = $state(false);
	let presentSavedAt = $state('');
	let presentError = $state('');
	let presentSize = $state(1.35);
	let mode = $state<'before' | 'during'>('before');
	let draft = $state('');
	let editorEl: HTMLTextAreaElement | null = $state(null);
	let presentEditorEl: HTMLTextAreaElement | null = $state(null);
	const rows = $derived(Math.min(40, Math.max(6, draft.split('\n').length + 1)));

	// Inline editing / during-meeting note-taking for written updates.
	const myUpdate = $derived(updates.find((u) => u.member_id === viewerId));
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
			editingUpdateId = null;
			try {
				await invalidateAll();
			} catch {
				location.reload();
			}
		} catch {
			updateError = 'Could not save update. Try again.';
		} finally {
			updateSaving = false;
		}
	}

	function applyDuringKeydown(
		e: KeyboardEvent,
		el: HTMLTextAreaElement,
		getText: () => string,
		setText: (next: string) => void
	) {
		if (mode !== 'during') return;
		const text = getText();
		const start = el.selectionStart;
		const end = el.selectionEnd;

		if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
			e.preventDefault();
			const before = text.slice(0, start);
			const after = text.slice(end);
			const lineStart = before.lastIndexOf('\n') + 1;
			const currentLine = before.slice(lineStart);
			if (currentLine.trim() === '>') {
				setText(text.slice(0, lineStart) + '\n' + after);
				tick().then(() => {
					el.selectionStart = el.selectionEnd = lineStart + 1;
				});
				return;
			}
			const insert = '\n> ';
			setText(before + insert + after);
			tick().then(() => {
				el.selectionStart = el.selectionEnd = start + insert.length;
			});
			return;
		}

		if (start === end && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== '>') {
			const lineStart = text.lastIndexOf('\n', start - 1) + 1;
			const lineEndIdx = text.indexOf('\n', start);
			const lineEnd = lineEndIdx === -1 ? text.length : lineEndIdx;
			const currentLine = text.slice(lineStart, lineEnd);
			if (currentLine.trim() === '') {
				e.preventDefault();
				const insert = `> ${e.key}`;
				setText(text.slice(0, start) + insert + text.slice(end));
				tick().then(() => {
					el.selectionStart = el.selectionEnd = start + insert.length;
				});
			}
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
		applyDuringKeydown(
			e,
			e.currentTarget as HTMLTextAreaElement,
			() => updateDraft,
			(v) => (updateDraft = v)
		);
	}

	function startPresent() {
		presenting = true;
		presentEditing = false;
		presentError = '';
		document.documentElement.requestFullscreen?.().catch(() => {});
	}

	function stopPresent() {
		presenting = false;
		presentEditing = false;
		if (document.fullscreenElement) {
			document.exitFullscreen?.().catch(() => {});
		}
	}

	function startPresentEdit() {
		if (!editing) draft = fullAgenda;
		presentEditing = true;
		presentError = '';
		tick().then(() => presentEditorEl?.focus());
	}

	async function savePresentNotes(e?: SubmitEvent) {
		e?.preventDefault();
		if (presentSaving) return;
		presentSaving = true;
		presentError = '';
		try {
			const fd = new FormData();
			fd.set('agenda', draft);
			fd.set('unified_notes', '1');
			const res = await fetch(`/meetings/${m.id}/agenda`, {
				method: 'POST',
				body: fd,
				headers: { accept: 'application/json' }
			});
			if (!res.ok) {
				presentError = 'Could not save. Try again.';
				return;
			}
			dropDraft(draftKey);
			presentSavedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
			presentEditing = false;
			await invalidateAll();
		} catch {
			presentError = 'Could not save. Try again.';
		} finally {
			presentSaving = false;
		}
	}

	function onPresentKey(e: KeyboardEvent) {
		if (!presenting) return;
		const tag = (e.target as HTMLElement | null)?.tagName;
		const inInput = tag === 'TEXTAREA' || tag === 'INPUT';
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && presentEditing) {
			e.preventDefault();
			savePresentNotes();
			return;
		}
		if (e.key === 'Escape') {
			if (presentEditing) presentEditing = false;
			else stopPresent();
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

	function startEdit(targetMode?: 'before' | 'during') {
		if (targetMode) mode = targetMode;
		draft = fullAgenda;
		editing = true;
	}

	function stopEdit() {
		editing = false;
		dropDraft(draftKey);
	}

	function switchMode(next: 'before' | 'during') {
		mode = next;
		if (presentEditing) {
			tick().then(() => presentEditorEl?.focus());
		} else if (editing) {
			tick().then(() => editorEl?.focus());
		}
	}

	/** In During-meeting mode, new lines automatically start with `> ` so they render in meeting-note blue. */
	function handleKeydown(e: KeyboardEvent) {
		applyDuringKeydown(
			e,
			e.currentTarget as HTMLTextAreaElement,
			() => draft,
			(v) => (draft = v)
		);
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
			// Re-check right on the next minute boundary (plus 50ms) so it flips sharp at HH:MM:00.
			const msToNextMinute = (60 - seconds) * 1000 + 50;
			timer = setTimeout(scheduleCheck, msToNextMinute);
		};
		if (!nowStarted) scheduleCheck();

		const old = readDraft(oldDraftKey);
		if (old !== null) {
			dropDraft(oldDraftKey);
			draft = old;
			editing = true;
		} else {
			const kept = readDraft(draftKey);
			if (kept !== null) {
				try {
					const k = JSON.parse(kept) as Kept;
					draft = k.text;
					if (nowStarted) mode = 'during';
					else if (k.mode === 'before' || k.mode === 'during') mode = k.mode;
					editing = true;
				} catch {
					dropDraft(draftKey);
				}
			}
		}
		return () => {
			if (timer) clearTimeout(timer);
		};
	});
	$effect(() => {
		if (editing || presentEditing) keepDraft(draftKey, JSON.stringify({ text: draft, mode } satisfies Kept));
	});
</script>

{#snippet writtenUpdatesBlock(inPresent: boolean)}
	{#if updates.length > 0 || (mayWriteUpdate && !inPresent)}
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
			{#each updates as u (u.member_id)}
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

<section class="card stack meeting-doc meeting-before-card" class:is-during-mode={editing && mode === 'during'} aria-label="Agenda and meeting notes" id="agenda">
	<div class="agenda-heading">
		<h2 class="section-title" style="margin: 0;">Agenda &amp; notes</h2>
		<div class="agenda-controls">
			<div class="seg mode-toggle" role="group" aria-label="Editing mode">
				<button type="button" class:active={mode === 'before'} aria-pressed={mode === 'before'} onclick={() => switchMode('before')}>Before</button>
				<button type="button" class:active={mode === 'during'} class:during-btn={mode === 'during'} aria-pressed={mode === 'during'} onclick={() => switchMode('during')}>During</button>
			</div>
			{#if !editing}
				{#if fullAgenda || updates.length > 0}
					<button type="button" class="btn small ghost" onclick={startPresent} title="Present agenda fullscreen">Present</button>
				{/if}
				<button type="button" class="btn small" class:during-edit-btn={mode === 'during'} onclick={() => startEdit(mode)}>
					{mode === 'during' ? 'Take notes' : fullAgenda ? 'Edit' : 'Write agenda'}
				</button>
			{/if}
		</div>
	</div>
	{@render writtenUpdatesBlock(false)}
	{#if editing}
		<form method="post" action="/meetings/{m.id}/agenda" class="stack doc-editor" onsubmit={() => dropDraft(draftKey)} onhubsubmitted={stopEdit}>
			<input type="hidden" name="unified_notes" value="1" />
			<Field
				label={mode === 'during' ? 'During meeting (new lines style as blue notes)' : 'Before meeting (agenda)'}
				hint={mode === 'during'
					? 'Press Enter under any agenda item to add blue meeting notes (> prefix). Switch to Before for normal agenda lines.'
					: '# Heading, - bullet, **bold**, [link](https://…), > during-meeting note'}
			>
				<textarea
					bind:this={editorEl}
					name="agenda"
					class:during-textarea={mode === 'during'}
					maxlength={80000}
					{rows}
					bind:value={draft}
					onkeydown={handleKeydown}
					use:growToFit={draft}
				></textarea>
			</Field>
			<div class="row">
				<button class="btn primary">Save</button>
				<button type="button" class="btn ghost" onclick={stopEdit}>Cancel</button>
			</div>
		</form>
	{:else if fullAgenda}
		<Markdown text={fullAgenda} />
	{:else if updates.length === 0}
		<p class="hint" style="margin: 0;">No agenda or notes yet.</p>
	{/if}
	{#if !editing}{@render children?.()}{/if}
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
				{#if presentSavedAt && !presentEditing}<span class="muted small">Saved {presentSavedAt}</span>{/if}
			</div>
			<div class="present-controls">
				<div class="seg mode-toggle" role="group" aria-label="Presentation editing mode">
					<button type="button" class:active={mode === 'before'} aria-pressed={mode === 'before'} onclick={() => switchMode('before')}>Before</button>
					<button type="button" class:active={mode === 'during'} class:during-btn={mode === 'during'} aria-pressed={mode === 'during'} onclick={() => switchMode('during')}>During</button>
				</div>
				{#if presentEditing}
					<button type="button" class="btn small primary" disabled={presentSaving} onclick={() => savePresentNotes()}>
						{presentSaving ? 'Saving…' : 'Save'}
					</button>
					<button type="button" class="btn small ghost" disabled={presentSaving} onclick={() => (presentEditing = false)}>Cancel</button>
				{:else}
					<button type="button" class="btn small" class:during-edit-btn={mode === 'during'} onclick={startPresentEdit}>
						{mode === 'during' ? 'Take notes' : 'Edit'}
					</button>
				{/if}
				<button type="button" class="btn small ghost" onclick={() => (presentSize = Math.max(1.0, Number((presentSize - 0.15).toFixed(2))))} aria-label="Smaller text">A−</button>
				<button type="button" class="btn small ghost" onclick={() => (presentSize = Math.min(2.2, Number((presentSize + 0.15).toFixed(2))))} aria-label="Larger text">A+</button>
				<button type="button" class="btn small" onclick={stopPresent}>Exit</button>
			</div>
		</header>
		<div class="present-body" style="--present-size: {presentSize}rem;">
			{#if presentError}<p class="bad" role="alert" style="font-size: 0.95rem; margin-bottom: 12px;">{presentError}</p>{/if}
			{@render writtenUpdatesBlock(true)}
			{#if presentEditing}
				<form class="present-editor-form" onsubmit={savePresentNotes}>
					<p class="muted" style="font-size: 0.9rem; margin: 0 0 10px;">
						{mode === 'during'
							? 'During-meeting mode: press Enter under any item to add blue meeting notes (> prefix). Press Cmd/Ctrl+S to save.'
							: 'Before-meeting mode: edit agenda Markdown. Press Cmd/Ctrl+S to save.'}
					</p>
					<textarea
						bind:this={presentEditorEl}
						class="present-textarea"
						class:during-textarea={mode === 'during'}
						maxlength={80000}
						{rows}
						bind:value={draft}
						onkeydown={handleKeydown}
						use:growToFit={draft}
					></textarea>
				</form>
			{:else}
				<Markdown text={fullAgenda} />
			{/if}
		</div>
	</div>
{/if}

<style>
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
		border-color: color-mix(in srgb, var(--blue) 40%, var(--line));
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
		padding: 36px 32px 72px;
		font-size: var(--present-size, 1.35rem);
		line-height: 1.65;
	}
	.present-body :global(h3) {
		font-size: 1.45em;
		margin: 1.1em 0 0.45em;
	}
	.present-body :global(h4) {
		font-size: 1.2em;
		margin: 1em 0 0.4em;
	}
	.present-body :global(li) {
		margin: 0.45em 0;
	}
	.present-body :global(.meeting-note) {
		padding: 8px 16px;
		margin: 0.4em 0 0.6em;
	}
	.present-editor-form {
		display: flex;
		flex-direction: column;
	}
	.present-textarea {
		width: 100%;
		min-height: 60vh;
		padding: 18px 20px;
		font-size: var(--present-size, 1.35rem);
		line-height: 1.6;
		border-radius: 12px;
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
