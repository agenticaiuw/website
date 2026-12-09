<script module lang="ts">
	import type { Live } from '$lib/site';

	const NAMES: Record<string, string> = {
		club: 'Club name', short_name: 'Short name', university: 'University', founded: 'Year founded',
		motto: 'Motto', email: 'Contact email', vision: 'Home statement', board: 'Board members',
		board_sentence: 'Board members', teams: 'Teams', teams_sentence: 'Teams', join_steps: 'How to join',
		stats_sentence: 'Community numbers', hive_goal: 'Hive goal', hive_semester: 'Hive semester plan', social_channels: 'Social channels'
	};
	const STATS: Record<string, string> = { discord: 'Discord members', mailing: 'Mailing list size', team: 'Project team members', majors: 'Number of majors' };
	const INSERTABLE: [string, string][] = [
		['{{club}}', 'Club name'], ['{{motto}}', 'Motto'], ['{{email}}', 'Contact email'], ['{{university}}', 'University'], ['{{founded}}', 'Year founded'],
		['{{stat:discord}}', 'Discord members'], ['{{stat:mailing}}', 'Mailing list size'], ['{{stat:team}}', 'Project team members'], ['{{stat:majors}}', 'Number of majors']
	];
	const TOKEN = /\{\{\s*([a-z_]+)(?::([^}]+))?\s*\}\}/gi;
	const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
	const tokVal = (name: string, arg: string | undefined, live: Live) => live[arg === undefined ? name.toLowerCase() : `${name.toLowerCase()}:${arg.trim().toLowerCase()}`] ?? '';
	const tokName = (name: string, arg?: string) => {
		const n = name.toLowerCase();
		if (n === 'stat' && arg) return STATS[arg.trim().toLowerCase()] ?? `${arg.trim()} count`;
		if (n === 'social' && arg) return `${arg.trim()} link`;
		return NAMES[n] ?? n.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
	};

	function chipHtml(raw: string, live: Live) {
		const m = /\{\{\s*([a-z_]+)(?::([^}]+))?\s*\}\}/i.exec(raw);
		const name = m ? tokName(m[1], m[2]) : raw;
		const val = m ? tokVal(m[1], m[2], live) : '';
		const preview = val.length > 42 ? `${val.slice(0, 40).trim()}…` : val;
		return `<span class="tok-chip" contenteditable="false" data-token="${esc(raw)}" title="${esc(val ? `Linked: “${val}”` : 'Linked value')}"><span class="tok-name">${esc(name)}</span>${preview ? `<span class="tok-val">${esc(preview)}</span>` : ''}</span>`;
	}

	function toEditorHtml(value: string, live: Live) {
		const chips: string[] = [];
		const marked = value.replace(TOKEN, (m) => `\u0000${chips.push(chipHtml(m, live)) - 1}\u0000`);
		return esc(marked).replace(/\*\*(.+?)\*\*/gs, '<b>$1</b>').replace(/\n/g, '<br>').replace(/\u0000(\d+)\u0000/g, (_, i: string) => chips[Number(i)] ?? '');
	}

	function serialize(root: Node): string {
		let out = '';
		root.childNodes.forEach((node, idx) => {
			if (node.nodeType === Node.TEXT_NODE) { out += (node.textContent ?? '').replace(/\u200b/g, '').replace(/\u00a0/g, ' '); return; }
			if (!(node instanceof HTMLElement)) return;
			if (node.dataset.token) { out += node.dataset.token; return; }
			if (node.tagName === 'BR') { out += '\n'; return; }
			const inner = serialize(node);
			if (node.tagName === 'DIV' || node.tagName === 'P') { out += (idx > 0 && !out.endsWith('\n') ? '\n' : '') + inner; return; }
			const bold = node.tagName === 'B' || node.tagName === 'STRONG' || node.style?.fontWeight === 'bold' || Number(node.style?.fontWeight) >= 600;
			out += bold && inner.trim() ? `**${inner}**` : inner;
		});
		return out;
	}

	const ranges = new WeakMap<HTMLElement, Range>();
	let installed = false;
	const editorOf = (el: EventTarget | null) => (el instanceof Element ? (el.closest('[data-tok-editor]') as HTMLElement | null) : null);
	const fieldOf = (el: Element) => el.closest('.tok-field') as HTMLElement | null;

	function sync(ed: HTMLElement) {
		const ta = fieldOf(ed)?.querySelector<HTMLTextAreaElement>('textarea[data-k]');
		if (!ta) return;
		const next = serialize(ed).replace(/\*\*\*\*/g, '').replace(/\n+$/, '');
		if (ta.value !== next) { ta.value = next; ta.dispatchEvent(new Event('input', { bubbles: true })); }
	}

	function restore(ed: HTMLElement) {
		ed.focus();
		const r = ranges.get(ed), sel = window.getSelection();
		if (r && sel) { sel.removeAllRanges(); sel.addRange(r); }
	}

	function installTokenEditors() {
		if (installed || typeof document === 'undefined') return;
		installed = true;
		const closeMenus = (except?: Element | null) =>
			document.querySelectorAll('[data-tok-menu].open').forEach((m) => {
				if (m === except) return;
				m.classList.remove('open');
				m.parentElement?.querySelector('[data-tok-menu-toggle]')?.setAttribute('aria-expanded', 'false');
			});
		document.addEventListener('input', (e) => { const ed = editorOf(e.target); if (ed) sync(ed); });
		document.addEventListener('keydown', (e) => {
			if (e.key === 'Escape') closeMenus();
			const ed = editorOf(e.target);
			if (!ed || e.key !== 'Enter') return;
			e.preventDefault();
			if (ed.dataset.multiline === '1') { document.execCommand('insertLineBreak'); sync(ed); }
		});
		document.addEventListener('paste', (e) => {
			const ed = editorOf(e.target);
			if (!ed) return;
			e.preventDefault();
			let text = e.clipboardData?.getData('text/plain') ?? '';
			if (ed.dataset.multiline !== '1') text = text.replace(/\s*\n\s*/g, ' ');
			document.execCommand('insertText', false, text);
			sync(ed);
		});
		document.addEventListener('selectionchange', () => {
			const sel = window.getSelection();
			if (!sel?.rangeCount) return;
			const ed = editorOf(sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement ?? null);
			if (ed) ranges.set(ed, sel.getRangeAt(0).cloneRange());
		});
		document.addEventListener('mousedown', (e) => {
			if (e.target instanceof Element && e.target.closest('[data-tok-bold], [data-tok-menu-toggle], [data-tok-insert-item]')) e.preventDefault();
		});
		document.addEventListener('click', (e) => {
			const t = e.target instanceof Element ? e.target : null;
			const toggle = t?.closest('[data-tok-menu-toggle]');
			if (toggle) {
				const menu = toggle.parentElement?.querySelector('[data-tok-menu]');
				closeMenus(menu);
				const open = !menu?.classList.contains('open');
				menu?.classList.toggle('open', open);
				toggle.setAttribute('aria-expanded', String(open));
				return;
			}
			const item = t?.closest<HTMLElement>('[data-tok-insert-item]');
			if (item) {
				const ed = fieldOf(item)?.querySelector<HTMLElement>('[data-tok-editor]');
				if (ed) { restore(ed); document.execCommand('insertHTML', false, `${item.dataset.chip ?? ''}\u00a0`); sync(ed); }
				return closeMenus();
			}
			const bold = t?.closest('[data-tok-bold]');
			if (bold) {
				const ed = fieldOf(bold)?.querySelector<HTMLElement>('[data-tok-editor]');
				if (ed) { restore(ed); document.execCommand('bold'); sync(ed); }
				return;
			}
			if (!t?.closest('[data-tok-menu]')) closeMenus();
		});
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';

	let { k, value = '', label, hint = '', optional = false, multiline = false, format = null, live = {} }: {
		k: string; value?: string; label: string; hint?: string; optional?: boolean; multiline?: boolean; format?: 'bold' | 'highlight' | null; live?: Live;
	} = $props();

	onMount(installTokenEditors);
	const html = $derived(toEditorHtml(value, live));
	const preview = (tok: string) => {
		const m = /\{\{\s*([a-z_]+)(?::([^}]+))?\s*\}\}/i.exec(tok);
		const v = m ? tokVal(m[1], m[2], live) : '';
		return v.length > 34 ? `${v.slice(0, 32).trim()}…` : v;
	};
</script>

<div class="field tok-field" class:tok-highlight={format === 'highlight'}>
	<span class="label">{label}{#if optional}<span class="muted"> (optional)</span>{/if}</span>
	<div class="tok-box">
		<div class="tok-editor" class:multi={multiline} contenteditable="true" role="textbox" aria-multiline={multiline} aria-label={label} spellcheck="true" data-tok-editor data-multiline={multiline ? '1' : '0'}>{@html html}</div>
		<div class="tok-tools">
			{#if format}<button type="button" class="tok-btn" data-tok-bold>{#if format === 'highlight'}<span class="tok-red">A</span> Highlight{:else}<b>B</b> Bold{/if}</button>{/if}
			<div class="tok-menu-wrap">
				<button type="button" class="tok-btn" data-tok-menu-toggle aria-haspopup="menu" aria-expanded="false">Insert linked value</button>
				<div class="tok-menu" role="menu" data-tok-menu>
					{#each INSERTABLE as [token, name] (token)}
						{@const v = preview(token)}
						<button type="button" role="menuitem" class="tok-menu-item" data-tok-insert-item data-chip={chipHtml(token, live)}>
							<span class="tok-menu-name">{name}</span>
							{#if v}<span class="tok-menu-val">{v}</span>{/if}
						</button>
					{/each}
				</div>
			</div>
		</div>
	</div>
	<textarea hidden data-k={k} {value}></textarea>
	{#if hint}<span class="hint">{hint}</span>{/if}
</div>

<style>
	.tok-box { border: 1px solid var(--line-strong); border-radius: var(--radius-sm); background: var(--bg); box-shadow: var(--shadow-sm); }
	.tok-box:focus-within { border-color: var(--accent); box-shadow: var(--ring); }
	.tok-editor { min-height: 40px; padding: 8px 12px; font: inherit; font-size: 15px; line-height: 1.5; color: var(--fg); outline: none; white-space: pre-wrap; overflow-wrap: anywhere; }
	.tok-editor.multi { min-height: 72px; }
	.tok-highlight .tok-editor :global(b), .tok-highlight .tok-editor :global(strong) { color: var(--accent); }
	.tok-tools { display: none; align-items: center; gap: 4px; padding: 4px 6px; border-top: 1px solid var(--line); }
	.tok-box:focus-within .tok-tools, .tok-box:has(.tok-menu.open) .tok-tools { display: flex; }
	.tok-menu-wrap { position: relative; }
	.tok-menu { position: absolute; top: calc(100% + 6px); left: 0; z-index: 40; display: none; flex-direction: column; min-width: 260px; padding: 5px; border-radius: 12px; border: 1px solid var(--line-strong); background: color-mix(in srgb,var(--raised) 92%,transparent); backdrop-filter: blur(14px); box-shadow: var(--shadow); }
	.tok-menu:global(.open) { display: flex; }
	.tok-menu-item { display: flex; align-items: baseline; justify-content: space-between; gap: 14px; width: 100%; padding: 7px 10px; border: 0; border-radius: 8px; background: transparent; color: var(--fg); font: 500 13.5px/1.3 var(--sans); text-align: left; cursor: pointer; }
	.tok-menu-item:hover { background: var(--surface-2); }
	.tok-menu-name { white-space: nowrap; }
	.tok-menu-val { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--faint); font-size: 12.5px; }
	.tok-btn { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 9px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--muted); font: 500 12.5px/1 var(--sans); cursor: pointer; }
	.tok-btn:hover { color: var(--fg); background: var(--surface-2); }
	.tok-red { color: var(--accent); font-weight: 800; }
	.tok-editor :global(.tok-chip) { display: inline-flex; align-items: baseline; gap: 6px; max-width: 100%; margin: 0 1px; padding: 1px 8px; border-radius: 999px; border: 1px solid color-mix(in srgb,var(--blue) 45%,var(--line)); background: color-mix(in srgb,var(--blue) 16%,var(--surface)); color: var(--fg); font-size: 13.5px; line-height: 1.5; user-select: all; }
	.tok-editor :global(.tok-name) { font-weight: 650; color: var(--blue); white-space: nowrap; }
	.tok-editor :global(.tok-val) { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
