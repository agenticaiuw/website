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
		zone = 'America/Chicago',
		children
	}: {
		m: MeetingRow;
		content: Content;
		/** Legacy separate meeting summary revisions, folded into the unified block as during-meeting notes. */
		revisions?: Revision[];
		/** Submitted written updates, displayed on top of the agenda (and in Presentation mode). */
		updates?: { member_id: number; name: string; body: string }[];
		started?: boolean;
		zone?: string;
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
		if (mode !== 'during') return;
		const el = e.currentTarget as HTMLTextAreaElement;
		const start = el.selectionStart;
		const end = el.selectionEnd;

		if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
			e.preventDefault();
			const before = draft.slice(0, start);
			const after = draft.slice(end);
			const lineStart = before.lastIndexOf('\n') + 1;
			const currentLine = before.slice(lineStart);
			// If pressing Enter on an empty `> ` line, drop the empty prefix and start a fresh line.
			if (currentLine.trim() === '>') {
				const next = draft.slice(0, lineStart) + '\n' + after;
				draft = next;
				tick().then(() => {
					el.selectionStart = el.selectionEnd = lineStart + 1;
				});
				return;
			}
			const insert = '\n> ';
			draft = before + insert + after;
			tick().then(() => {
				el.selectionStart = el.selectionEnd = start + insert.length;
			});
			return;
		}

		// Typing the first printable character on an empty line in During-meeting mode auto-prefixes `> `.
		if (
			start === end &&
			e.key.length === 1 &&
			!e.metaKey &&
			!e.ctrlKey &&
			!e.altKey &&
			e.key !== '>'
		) {
			const lineStart = draft.lastIndexOf('\n', start - 1) + 1;
			const lineEndIdx = draft.indexOf('\n', start);
			const lineEnd = lineEndIdx === -1 ? draft.length : lineEndIdx;
			const currentLine = draft.slice(lineStart, lineEnd);
			if (currentLine.trim() === '') {
				e.preventDefault();
				const insert = `> ${e.key}`;
				draft = draft.slice(0, start) + insert + draft.slice(end);
				tick().then(() => {
					el.selectionStart = el.selectionEnd = start + insert.length;
				});
			}
		}
	}

	onMount(() => {
		const nowStarted = hasStartedNow();
		mode = nowStarted ? 'during' : 'before';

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
	{#if updates.length > 0 && !editing}
		<div class="agenda-updates" id="updates">
			<h3 class="agenda-updates-title">Written updates</h3>
			{#each updates as u (u.member_id)}
				<div class="agenda-update-item">
					<p class="update-who"><a href="/people/{u.member_id}">{u.name}</a></p>
					<Markdown text={u.body} />
				</div>
			{/each}
		</div>
	{/if}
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
				{#if updates.length > 0}
					<div class="agenda-updates present-updates">
						<h3 class="agenda-updates-title">Written updates</h3>
						{#each updates as u (u.member_id)}
							<div class="agenda-update-item">
								<p class="update-who">{u.name}</p>
								<Markdown text={u.body} />
							</div>
						{/each}
					</div>
				{/if}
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
	.agenda-update-item .update-who {
		margin: 0 0 4px;
		font-weight: 600;
	}
	.present-updates {
		margin-bottom: 24px;
		padding-bottom: 24px;
	}
</style>
