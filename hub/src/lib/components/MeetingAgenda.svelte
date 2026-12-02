<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
	import { growToFit } from '$lib/actions.js';
	import { agendaDocument } from '$lib/agenda-doc';
	import { dropDraft, keepDraft, readDraft } from '$lib/drafts';
	import type { Content, Revision } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';
	import Field from './Field.svelte';
	import Markdown from './Markdown.svelte';

	let {
		m,
		content,
		checklist = [],
		decisions = [],
		revisions = [],
		started = false,
		zone = 'America/Chicago',
		children
	}: {
		m: MeetingRow;
		content: Content;
		/** The agenda's checklist items and decisions: Edit opens them in the same text as the agenda. */
		checklist?: { id: number; title: string; done: number }[];
		decisions?: { id: number; question: string; summary: string }[];
		/** Legacy separate meeting summary revisions, folded into the unified block as during-meeting notes. */
		revisions?: Revision[];
		started?: boolean;
		zone?: string;
		/** The checklist and decisions as they show under the agenda's text when it isn't being edited. */
		children?: Snippet;
	} = $props();

	/** So the agenda isn't called empty when it has a checklist or decisions. */
	const totalItems = $derived(checklist.length + decisions.length);
	const doneItems = $derived(checklist.filter((c) => c.done).length + decisions.filter((d) => !!d.summary).length);
	const hasItems = $derived(totalItems > 0);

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

	/** The agenda, notes, checklist and decisions as the one text Edit opens. */
	const wholeText = $derived(
		agendaDocument(
			fullAgenda,
			checklist.map((c) => ({ title: c.title, done: !!c.done })),
			decisions
		)
	);

	// The whole document is edited right here in the card, as one text saved in one go.
	type Kept = { text: string; base: string; checklistIds: string; decisionIds: string; mode?: 'before' | 'during' };
	const draftKey = $derived(`meeting:${m.id}:agenda-doc`);
	const oldDraftKey = $derived(`meeting:${m.id}:agenda`);
	let editing = $state(false);
	let mode = $state<'before' | 'during'>('before');
	let draft = $state('');
	let opened = $state({ base: '', checklistIds: '', decisionIds: '' });
	let editorEl: HTMLTextAreaElement | null = $state(null);
	const rows = $derived(Math.min(40, Math.max(6, draft.split('\n').length + 1)));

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

	const openedNow = () => ({ base: wholeText, checklistIds: checklist.map((c) => c.id).join(','), decisionIds: decisions.map((d) => d.id).join(',') });

	function startEdit(targetMode?: 'before' | 'during') {
		if (targetMode) mode = targetMode;
		draft = wholeText;
		opened = openedNow();
		editing = true;
	}

	function stopEdit() {
		editing = false;
		dropDraft(draftKey);
	}

	function switchMode(next: 'before' | 'during') {
		mode = next;
		if (editing) {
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
			draft = agendaDocument(
				old,
				checklist.map((c) => ({ title: c.title, done: !!c.done })),
				decisions
			);
			opened = openedNow();
			editing = true;
		} else {
			const kept = readDraft(draftKey);
			if (kept !== null) {
				try {
					const k = JSON.parse(kept) as Kept;
					draft = k.text;
					opened = { base: k.base, checklistIds: k.checklistIds, decisionIds: k.decisionIds };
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
		if (editing) keepDraft(draftKey, JSON.stringify({ text: draft, ...opened, mode } satisfies Kept));
	});
</script>

<section class="card stack meeting-doc meeting-before-card" class:is-during-mode={editing && mode === 'during'} aria-label="Agenda and meeting notes" id="agenda">
	<div class="agenda-heading">
		<h2 class="section-title" style="margin: 0;">
			Agenda &amp; notes {#if totalItems}<span class="muted" style="font-weight: 400; font-size: 0.9rem;">· {doneItems}/{totalItems}</span>{/if}
		</h2>
		<div class="agenda-controls">
			<div class="seg mode-toggle" role="group" aria-label="Editing mode">
				<button type="button" class:active={mode === 'before'} aria-pressed={mode === 'before'} onclick={() => switchMode('before')}>Before</button>
				<button type="button" class:active={mode === 'during'} class:during-btn={mode === 'during'} aria-pressed={mode === 'during'} onclick={() => switchMode('during')}>During</button>
			</div>
			{#if !editing}
				<button type="button" class="btn small" class:during-edit-btn={mode === 'during'} onclick={() => startEdit(mode)}>
					{mode === 'during' ? 'Take notes' : fullAgenda || hasItems ? 'Edit' : 'Write agenda'}
				</button>
			{/if}
		</div>
	</div>
	{#if editing}
		<form method="post" action="/meetings/{m.id}/agenda" class="stack doc-editor" onsubmit={() => dropDraft(draftKey)} onhubsubmitted={stopEdit}>
			<input type="hidden" name="base" value={opened.base} />
			<input type="hidden" name="checklist_ids" value={opened.checklistIds} />
			<input type="hidden" name="decision_ids" value={opened.decisionIds} />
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
	{:else if !hasItems}
		<p class="hint" style="margin: 0;">No agenda or notes yet.</p>
	{/if}
	{#if !editing}{@render children?.()}{/if}
</section>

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
</style>
