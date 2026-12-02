<script lang="ts">
	import { onMount } from 'svelte';
	import { growToFit } from '$lib/actions.js';
	import { dropDraft, keepDraft, readDraft } from '$lib/drafts';
	import type { Revision } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';
	import Field from './Field.svelte';
	import Markdown from './Markdown.svelte';

	let { m, revisions }: { m: MeetingRow; revisions: Revision[] } = $props();

	/** Combine m.notes with latest revision of any legacy summary blocks into one Markdown doc. */
	const fullNotes = $derived.by(() => {
		const parts: string[] = [];
		if (m.notes.trim()) parts.push(m.notes.trim());
		const latest = new Map<string, Revision>();
		for (const r of revisions) latest.set(r.entry_id, r);
		for (const r of latest.values()) {
			if (r.body.trim()) parts.push(r.body.trim());
		}
		return parts.join('\n\n');
	});

	// Written right here in the card, so the agenda, checklist, decisions and action items stay in use meanwhile.
	const draftKey = $derived(`meeting:${m.id}:notes`);
	let editing = $state(false);
	let draft = $state('');
	const rows = $derived(Math.min(40, Math.max(6, draft.split('\n').length + 1)));

	function startEdit() {
		draft = fullNotes;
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

<section class="card stack meeting-summary" aria-labelledby="summary">
	<div class="agenda-heading">
		<h2 class="section-title" id="summary" style="margin: 0;">Meeting notes</h2>
		{#if !editing}<button type="button" class="btn small" onclick={startEdit}>{fullNotes ? 'Edit notes' : 'Write notes'}</button>{/if}
	</div>
	{#if editing}
		<form method="post" action="/meetings/{m.id}/summary" class="stack doc-editor" onsubmit={() => dropDraft(draftKey)} onhubsubmitted={stopEdit}>
			<Field label="Meeting notes (Markdown)" hint="# Heading, - bullet, **bold**, [link](https://…)">
				<textarea name="notes" maxlength={50000} {rows} bind:value={draft} use:growToFit={draft}></textarea>
			</Field>
			<div class="row">
				<button class="btn primary">Save notes</button>
				<button type="button" class="btn ghost" onclick={stopEdit}>Cancel</button>
			</div>
		</form>
	{:else if fullNotes}
		<Markdown text={fullNotes} />
	{:else}
		<p class="hint" style="margin: 0;">No meeting notes yet.</p>
	{/if}
</section>

<style>
	.meeting-summary {
		border-left: 3px solid var(--accent);
		background: color-mix(in srgb, var(--surface) 78%, var(--bg));
	}
</style>
