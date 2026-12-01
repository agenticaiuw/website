<script lang="ts">
	import type { Content } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';
	import Field from './Field.svelte';
	import Markdown from './Markdown.svelte';

	let { m, content, editing = $bindable(false) }: { m: MeetingRow; content: Content; editing?: boolean } = $props();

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

	let draft = $state('');

	function startEdit() {
		draft = fullAgenda;
		editing = true;
	}
</script>

{#if editing}
	<form method="post" action="/meetings/{m.id}/agenda" class="handbook-editor" id="agenda">
		<div class="card stack">
			<Field label="Agenda (Markdown)" hint="# Heading, - bullet, **bold**, [link](https://…)">
				<textarea name="agenda" maxlength={50000} bind:value={draft}></textarea>
			</Field>
			<div class="row">
				<button class="btn primary">Save agenda</button>
				<button type="button" class="btn ghost" onclick={() => (editing = false)}>Cancel</button>
			</div>
		</div>
		<article class="card handbook" aria-label="Preview">
			<Markdown text={draft} empty="Nothing here yet." />
		</article>
	</form>
{:else}
	<section class="card stack meeting-doc" aria-label="Agenda" id="agenda">
		<div class="agenda-heading">
			<h2 class="section-title" style="margin: 0;">Agenda</h2>
			<button type="button" class="btn small" onclick={startEdit}>{fullAgenda ? 'Edit' : 'Write agenda'}</button>
		</div>
		{#if fullAgenda}
			<Markdown text={fullAgenda} />
		{:else}
			<p class="hint" style="margin: 0;">No agenda yet.</p>
		{/if}
	</section>
{/if}
