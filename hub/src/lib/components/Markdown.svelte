<script lang="ts">
	import { isRichHtml, sanitizeDocHtml } from '$lib/doc-html';
	import { renderMarkdown } from '$lib/markdown';
	import Empty from './Empty.svelte';

	let {
		text,
		empty = '',
		checklistBullets = false,
		onToggleLine
	}: {
		text: string;
		empty?: string;
		checklistBullets?: boolean;
		onToggleLine?: (lineIndex: number, checked: boolean) => void;
	} = $props();

	const rendered = $derived(isRichHtml(text) ? sanitizeDocHtml(text) : renderMarkdown(text, { checklistBullets }));

	function handleChange(e: Event) {
		const target = e.target as HTMLInputElement | null;
		if (!target || target.type !== 'checkbox' || !target.dataset.lineIndex) return;
		const idx = Number(target.dataset.lineIndex);
		if (Number.isInteger(idx) && idx >= 0) onToggleLine?.(idx, target.checked);
	}
</script>

{#if text.trim()}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="prose" class:prose-checklist={checklistBullets} onchange={handleChange}>
		{@html rendered}
	</div>
{:else if empty}
	<Empty>{empty}</Empty>
{/if}

<style>
	.prose-checklist :global(ul) {
		list-style: none;
		padding-left: 0;
	}
	.prose-checklist :global(li.agenda-check) {
		list-style: none;
		margin: 0.45em 0;
	}
	.prose-checklist :global(.agenda-check-row) {
		display: flex;
		align-items: flex-start;
		gap: 0.65em;
		cursor: pointer;
	}
	.prose-checklist :global(.agenda-check-box) {
		appearance: none;
		-webkit-appearance: none;
		flex: 0 0 auto;
		width: 1.05em;
		height: 1.05em;
		margin-top: 0.25em;
		border-radius: 0.28em;
		border: 1.5px solid color-mix(in srgb, var(--muted) 75%, var(--fg));
		background: transparent;
		cursor: pointer;
		position: relative;
		transition: background-color 0.14s ease, border-color 0.14s ease;
	}
	.prose-checklist :global(.agenda-check-box:hover) {
		border-color: var(--fg);
	}
	.prose-checklist :global(.agenda-check-box:checked) {
		background: var(--accent, #e53935);
		border-color: var(--accent, #e53935);
	}
	.prose-checklist :global(.agenda-check-box:checked::after) {
		content: '';
		position: absolute;
		left: 0.31em;
		top: 0.11em;
		width: 0.28em;
		height: 0.56em;
		border: solid #fff;
		border-width: 0 2px 2px 0;
		transform: rotate(42deg);
	}
	.prose-checklist :global(li.agenda-check.done .agenda-check-text) {
		text-decoration: line-through;
		color: var(--muted);
	}
	.prose :global(img) {
		display: block;
		max-width: 100%;
		max-height: 460px;
		height: auto;
		margin: 0.6em 0;
		border-radius: 8px;
		border: 1px solid var(--line);
	}
	.prose :global(ul[data-type='taskList']) {
		list-style: none;
		padding-left: 0;
	}
	.prose :global(li[data-type='taskItem']) {
		display: flex;
		align-items: flex-start;
		gap: 0.55em;
		margin: 0.3em 0;
	}
	.prose :global(li[data-type='taskItem'] > label) {
		display: none;
	}
	.prose :global(li[data-type='taskItem']::before) {
		content: '○';
		color: var(--muted);
		flex: 0 0 auto;
	}
	.prose :global(li[data-type='taskItem'][data-checked='true']::before) {
		content: '✓';
		color: var(--good, #34d399);
	}
	.prose :global(li[data-type='taskItem'][data-checked='true'] > p) {
		text-decoration: line-through;
		color: var(--muted);
	}
	.prose :global(blockquote) {
		margin: 0.45em 0 0.45em 0.4em;
		padding: 6px 12px;
		border-left: 3px solid var(--blue, #60a5fa);
		background: color-mix(in srgb, var(--blue-surface, rgba(59, 130, 246, 0.12)) 65%, transparent);
		border-radius: 0 8px 8px 0;
	}
</style>
