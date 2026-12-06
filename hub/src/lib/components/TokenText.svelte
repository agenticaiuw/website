<script lang="ts">
	import { onMount } from 'svelte';
	import type { Live } from '$lib/live';
	import { chipHtml, INSERTABLE, installTokenEditors, toEditorHtml } from '$lib/token-editor';

	/** One website text field: what you see is what the site shows. Linked values are chips, formatting is a button. */
	let {
		k,
		value = '',
		label,
		hint = '',
		optional = false,
		multiline = false,
		format = null,
		live = {}
	}: { k: string; value?: string; label: string; hint?: string; optional?: boolean; multiline?: boolean; format?: 'bold' | 'highlight' | null; live?: Live } = $props();

	onMount(installTokenEditors);
	const html = $derived(toEditorHtml(value, live));
</script>

<div class="field tok-field" class:tok-highlight={format === 'highlight'}>
	<span class="label">{label}{#if optional}<span class="muted">{' (optional)'}</span>{/if}</span>
	<div class="tok-box">
		<div class="tok-editor" class:multi={multiline} contenteditable="true" role="textbox" aria-multiline={multiline} aria-label={label} spellcheck="true" data-tok-editor data-multiline={multiline ? '1' : '0'}>{@html html}</div>
		<div class="tok-tools">
			{#if format}
				<button type="button" class="tok-btn" data-tok-bold title={format === 'highlight' ? 'Make the selected words red' : 'Bold the selected words'}>{#if format === 'highlight'}<span class="tok-red">A</span> Highlight{:else}<b>B</b> Bold{/if}</button>
			{/if}
			<select class="tok-insert" data-tok-insert aria-label="Insert a linked value">
				<option value="">+ Linked value</option>
				{#each INSERTABLE as [token, name] (token)}
					<option value={token} data-chip={chipHtml(token, live)}>{name}</option>
				{/each}
			</select>
		</div>
	</div>
	<textarea hidden data-k={k} value={value}></textarea>
	{#if hint}<span class="hint">{hint}</span>{/if}
</div>

<style>
	.tok-box {
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-sm);
		background: var(--bg);
		box-shadow: var(--shadow-sm);
		transition: border-color 0.12s, box-shadow 0.12s;
	}
	.tok-box:focus-within {
		border-color: var(--accent);
		box-shadow: var(--ring);
	}
	.tok-editor {
		min-height: 40px;
		padding: 8px 12px;
		font: inherit;
		font-size: 15px;
		line-height: 1.5;
		color: var(--fg);
		outline: none;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.tok-editor.multi {
		min-height: 72px;
	}
	.tok-highlight .tok-editor :global(b),
	.tok-highlight .tok-editor :global(strong) {
		color: var(--accent);
	}
	.tok-tools {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 4px 6px;
		border-top: 1px solid var(--line);
	}
	.tok-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 26px;
		padding: 0 9px;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		color: var(--muted);
		font: 500 12.5px/1 var(--sans);
		cursor: pointer;
	}
	.tok-btn:hover {
		color: var(--fg);
		background: var(--surface-2);
	}
	.tok-red {
		color: var(--accent);
		font-weight: 800;
	}
	.tok-insert {
		width: auto;
		min-height: 26px;
		height: 26px;
		padding: 0 26px 0 9px;
		border: 1px solid transparent;
		background-color: transparent;
		box-shadow: none;
		color: var(--muted);
		font-size: 12.5px;
		background-position: calc(100% - 13px) 55%, calc(100% - 8px) 55%;
	}
	.tok-insert:hover {
		color: var(--fg);
		background-color: var(--surface-2);
	}
	.tok-editor :global(.tok-chip) {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
		max-width: 100%;
		margin: 0 1px;
		padding: 1px 8px;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--blue) 45%, var(--line));
		background: color-mix(in srgb, var(--blue) 16%, var(--surface));
		color: var(--fg);
		font-size: 13.5px;
		line-height: 1.5;
		user-select: all;
		cursor: default;
		vertical-align: baseline;
	}
	.tok-editor :global(.tok-name) {
		font-weight: 650;
		color: var(--blue);
		white-space: nowrap;
	}
	.tok-editor :global(.tok-val) {
		color: var(--muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
