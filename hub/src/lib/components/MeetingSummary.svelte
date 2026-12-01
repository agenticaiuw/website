<script lang="ts">
	import type { Revision } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';
	import Field from './Field.svelte';
	import Markdown from './Markdown.svelte';

	let { m, revisions, editing = $bindable(false) }: { m: MeetingRow; revisions: Revision[]; editing?: boolean } = $props();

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

	let draft = $state('');

	function startEdit() {
		draft = fullNotes;
		editing = true;
	}
</script>

{#if editing}
	<form method="post" action="/meetings/{m.id}/summary" class="handbook-editor" id="summary">
		<div class="card stack">
			<Field label="Meeting notes (Markdown)" hint="# Heading, - bullet, **bold**, [link](https://…)">
				<textarea name="notes" maxlength={50000} bind:value={draft}></textarea>
			</Field>
			<div class="row">
				<button class="btn primary">Save notes</button>
				<button type="button" class="btn ghost" onclick={() => (editing = false)}>Cancel</button>
			</div>
		</div>
		<article class="card handbook" aria-label="Preview">
			<Markdown text={draft} empty="Nothing here yet." />
		</article>
	</form>
{:else}
	<section class="card stack meeting-summary" aria-labelledby="summary">
		<div class="agenda-heading">
			<h2 class="section-title" id="summary" style="margin: 0;">Meeting notes</h2>
			<button type="button" class="btn small" onclick={startEdit}>{fullNotes ? 'Edit' : 'Write notes'}</button>
		</div>
		{#if fullNotes}
			<Markdown text={fullNotes} />
		{:else}
			<p class="hint" style="margin: 0;">No meeting notes yet.</p>
		{/if}
	</section>
{/if}
