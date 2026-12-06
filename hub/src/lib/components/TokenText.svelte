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
	const livePreview = (token: string) => {
		const m = /\{\{\s*([a-z_]+)(?::([^}]+))?\s*\}\}/i.exec(token);
		const v = m ? live[m[2] === undefined ? m[1].toLowerCase() : `${m[1].toLowerCase()}:${m[2].trim().toLowerCase()}`] ?? '' : '';
		return v.length > 34 ? `${v.slice(0, 32).trim()}…` : v;
	};
</script>

<div class="field tok-field" class:tok-highlight={format === 'highlight'}>
	<span class="label">{label}{#if optional}<span class="muted">{' (optional)'}</span>{/if}</span>
	<div class="tok-box">
		<div class="tok-editor" class:multi={multiline} contenteditable="true" role="textbox" aria-multiline={multiline} aria-label={label} spellcheck="true" data-tok-editor data-multiline={multiline ? '1' : '0'}>{@html html}</div>
		<div class="tok-tools">
			{#if format}
				<button type="button" class="tok-btn" data-tok-bold title={format === 'highlight' ? 'Make the selected words red' : 'Bold the selected words'}>{#if format === 'highlight'}<span class="tok-red">A</span> Highlight{:else}<b>B</b> Bold{/if}</button>
			{/if}
			<div class="tok-menu-wrap">
				<button type="button" class="tok-btn" data-tok-menu-toggle aria-haspopup="menu" aria-expanded="false">
					<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5" /><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" /></svg>
					Insert linked value
				</button>
				<div class="tok-menu" role="menu" data-tok-menu>
					{#each INSERTABLE as [token, name] (token)}
						{@const v = livePreview(token)}
						<button type="button" role="menuitem" class="tok-menu-item" data-tok-insert-item data-chip={chipHtml(token, live)}>
							<span class="tok-menu-name">{name}</span>
							{#if v}<span class="tok-menu-val">{v}</span>{/if}
						</button>
					{/each}
				</div>
			</div>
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
		display: none;
		align-items: center;
		gap: 4px;
		padding: 4px 6px;
		border-top: 1px solid var(--line);
	}
	.tok-box:focus-within .tok-tools,
	.tok-box:has(.tok-menu.open) .tok-tools {
		display: flex;
	}
	.tok-menu-wrap {
		position: relative;
	}
	.tok-menu {
		position: absolute;
		top: calc(100% + 6px);
		left: 0;
		z-index: 40;
		display: none;
		flex-direction: column;
		min-width: 260px;
		padding: 5px;
		border-radius: 12px;
		border: 1px solid var(--line-strong);
		background: color-mix(in srgb, var(--raised) 92%, transparent);
		-webkit-backdrop-filter: blur(14px);
		backdrop-filter: blur(14px);
		box-shadow: var(--shadow);
		animation: tok-menu-in 0.12s ease-out;
	}
	.tok-menu:global(.open) {
		display: flex;
	}
	@keyframes tok-menu-in {
		from { opacity: 0; transform: translateY(-3px); }
		to { opacity: 1; transform: translateY(0); }
	}
	.tok-menu-item {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 14px;
		width: 100%;
		padding: 7px 10px;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--fg);
		font: 500 13.5px/1.3 var(--sans);
		text-align: left;
		cursor: pointer;
	}
	.tok-menu-item:hover,
	.tok-menu-item:focus-visible {
		background: var(--surface-2);
		outline: none;
	}
	.tok-menu-name {
		white-space: nowrap;
	}
	.tok-menu-val {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--faint);
		font-size: 12.5px;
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
