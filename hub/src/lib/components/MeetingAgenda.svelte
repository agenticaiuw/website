<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { growToFit } from '$lib/actions.js';
	import { agendaDocument } from '$lib/agenda-doc';
	import { dropDraft, keepDraft, readDraft } from '$lib/drafts';
	import type { Content } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';
	import Field from './Field.svelte';
	import Markdown from './Markdown.svelte';

	let {
		m,
		content,
		checklist = [],
		decisions = [],
		children
	}: {
		m: MeetingRow;
		content: Content;
		/** The agenda's checklist items and decisions: Edit opens them in the same text as the agenda. */
		checklist?: { id: number; title: string; done: number }[];
		decisions?: { id: number; question: string; summary: string }[];
		/** The checklist and decisions as they show under the agenda's text when it isn't being edited. */
		children?: Snippet;
	} = $props();
	/** So the agenda isn't called empty when it has a checklist or decisions. */
	const totalItems = $derived(checklist.length + decisions.length);
	const doneItems = $derived(checklist.filter((c) => c.done).length + decisions.filter((d) => !!d.summary).length);
	const hasItems = $derived(totalItems > 0);

	/** Combine m.agenda with any legacy structured agenda items so nothing is ever lost. */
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
		return parts.join('\n\n');
	});

	/** The agenda, its checklist and its decisions as the one text Edit opens. */
	const wholeText = $derived(
		agendaDocument(
			fullAgenda,
			checklist.map((c) => ({ title: c.title, done: !!c.done })),
			decisions
		)
	);

	// The whole document is edited right here in the card, as one text saved in one go. With it goes what it
	// opened with (the text, and the record behind each checklist and decision line), so the save only writes
	// what was changed. All of it is kept across a reload, since other forms on the page reload it.
	type Kept = { text: string; base: string; checklistIds: string; decisionIds: string };
	const draftKey = $derived(`meeting:${m.id}:agenda-doc`);
	const oldDraftKey = $derived(`meeting:${m.id}:agenda`);
	let editing = $state(false);
	let draft = $state('');
	let opened = $state({ base: '', checklistIds: '', decisionIds: '' });
	const rows = $derived(Math.min(40, Math.max(6, draft.split('\n').length + 1)));

	const openedNow = () => ({ base: wholeText, checklistIds: checklist.map((c) => c.id).join(','), decisionIds: decisions.map((d) => d.id).join(',') });
	function startEdit() {
		draft = wholeText;
		opened = openedNow();
		editing = true;
	}
	function stopEdit() {
		editing = false;
		dropDraft(draftKey);
	}
	onMount(() => {
		// A draft from before the checklist and decisions joined the text held the agenda's own text only.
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
			return;
		}
		const kept = readDraft(draftKey);
		if (kept === null) return;
		try {
			const k = JSON.parse(kept) as Kept;
			draft = k.text;
			opened = { base: k.base, checklistIds: k.checklistIds, decisionIds: k.decisionIds };
			editing = true;
		} catch {
			dropDraft(draftKey);
		}
	});
	$effect(() => {
		if (editing) keepDraft(draftKey, JSON.stringify({ text: draft, ...opened } satisfies Kept));
	});
</script>

<section class="card stack meeting-doc meeting-before-card" aria-label="Agenda" id="agenda">
	<div class="agenda-heading">
		<h2 class="section-title" style="margin: 0;">
			Agenda {#if totalItems}<span class="muted" style="font-weight: 400; font-size: 0.9rem;">· {doneItems}/{totalItems}</span>{/if}
		</h2>
		{#if !editing}<button type="button" class="btn small" onclick={startEdit}>{fullAgenda || hasItems ? 'Edit' : 'Write agenda'}</button>{/if}
	</div>
	{#if editing}
		<form method="post" action="/meetings/{m.id}/agenda" class="stack doc-editor" onsubmit={() => dropDraft(draftKey)} onhubsubmitted={stopEdit}>
			<input type="hidden" name="base" value={opened.base} />
			<input type="hidden" name="checklist_ids" value={opened.checklistIds} />
			<input type="hidden" name="decision_ids" value={opened.decisionIds} />
			<Field label="Agenda (Markdown)" hint="# Heading, - bullet, **bold**, [link](https://…)">
				<textarea name="agenda" maxlength={80000} {rows} bind:value={draft} use:growToFit={draft}></textarea>
			</Field>
			<div class="row">
				<button class="btn primary">Save agenda</button>
				<button type="button" class="btn ghost" onclick={stopEdit}>Cancel</button>
			</div>
		</form>
	{:else if fullAgenda}
		<Markdown text={fullAgenda} />
	{:else if !hasItems}
		<p class="hint" style="margin: 0;">No agenda yet.</p>
	{/if}
	{#if !editing}{@render children?.()}{/if}
</section>
