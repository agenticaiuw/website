<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { dropDraft, keepDraft, readDraft } from '$lib/drafts';
	import type { Content } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';
	import Field from './Field.svelte';
	import Markdown from './Markdown.svelte';

	let {
		m,
		content,
		hasItems = false,
		children
	}: {
		m: MeetingRow;
		content: Content;
		/** Whether the agenda has checklist items or decisions, so it isn't called empty when it has those. */
		hasItems?: boolean;
		/** The agenda's checklist and decisions, shown under its text as sections of the same document. */
		children?: Snippet;
	} = $props();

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

	// The text is edited right here in the card. Nothing else on the page goes away while it is.
	const draftKey = $derived(`meeting:${m.id}:agenda`);
	let editing = $state(false);
	let draft = $state('');
	const rows = $derived(Math.min(40, Math.max(6, draft.split('\n').length + 1)));

	function startEdit() {
		draft = fullAgenda;
		editing = true;
	}
	function stopEdit() {
		editing = false;
		dropDraft(draftKey);
	}
	onMount(() => {
		const kept = readDraft(draftKey);
		if (kept === null) return;
		draft = kept;
		editing = true;
	});
	$effect(() => {
		if (editing) keepDraft(draftKey, draft);
	});
</script>

<section class="card stack meeting-doc" aria-label="Agenda" id="agenda">
	<div class="agenda-heading">
		<h2 class="section-title" style="margin: 0;">Agenda</h2>
		{#if !editing}<button type="button" class="btn small" onclick={startEdit}>{fullAgenda ? 'Edit' : 'Write agenda'}</button>{/if}
	</div>
	{#if editing}
		<form method="post" action="/meetings/{m.id}/agenda" class="stack doc-editor" onsubmit={() => dropDraft(draftKey)}>
			<Field label="Agenda (Markdown)" hint="# Heading, - bullet, **bold**, [link](https://…)">
				<textarea name="agenda" maxlength={50000} {rows} bind:value={draft}></textarea>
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
	{@render children?.()}
</section>
