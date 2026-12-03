<script lang="ts">
	import { tick } from 'svelte';
	import { renderInline } from '$lib/markdown';
	import SlashMenu from './SlashMenu.svelte';

	export type DocBlock =
		| { id: string; kind: 'check'; checked: boolean; text: string }
		| { id: string; kind: 'note'; text: string }
		| { id: string; kind: 'heading'; level: 1 | 2 | 3; text: string }
		| { id: string; kind: 'divider'; text: '' }
		| { id: string; kind: 'text'; text: string };

	let nextId = 1;
	const uid = () => `b${nextId++}`;

	function parseMarkdownToBlocks(src: string): DocBlock[] {
		const lines = src.split(/\r?\n/);
		const out: DocBlock[] = [];
		for (const raw of lines) {
			const line = raw.trimEnd();
			if (!line.trim()) continue;
			let m: RegExpMatchArray | null;
			if (/^\s*---+\s*$/.test(line)) {
				out.push({ id: uid(), kind: 'divider', text: '' });
			} else if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
				out.push({ id: uid(), kind: 'heading', level: m[1].length as 1 | 2 | 3, text: m[2] });
			} else if ((m = line.match(/^\s*>\s?(.*)$/))) {
				out.push({ id: uid(), kind: 'note', text: m[1] });
			} else if ((m = line.match(/^\s*[-*•]\s+\[( |x|X)\]\s*(.*)$/))) {
				out.push({ id: uid(), kind: 'check', checked: m[1].toLowerCase() === 'x', text: m[2] });
			} else if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
				out.push({ id: uid(), kind: 'check', checked: false, text: m[1] });
			} else {
				out.push({ id: uid(), kind: 'text', text: line });
			}
		}
		return out;
	}

	function serializeBlocksToMarkdown(blocks: DocBlock[]): string {
		const lines: string[] = [];
		for (const b of blocks) {
			if (b.kind === 'divider') {
				lines.push('---');
			} else if (b.kind === 'heading') {
				if (b.text.trim()) lines.push(`${'#'.repeat(b.level)} ${b.text}`);
			} else if (b.kind === 'note') {
				if (b.text.trim()) lines.push(`> ${b.text}`);
			} else if (b.kind === 'check') {
				if (b.text.trim()) lines.push(`- [${b.checked ? 'x' : ' '}] ${b.text}`);
			} else if (b.text.trim()) {
				lines.push(b.text);
			}
		}
		return lines.join('\n');
	}

	let {
		value = '',
		mode = 'before',
		meetingId,
		meetingTitle = '',
		teamId,
		canCreateAction = false,
		actionPeople = [],
		defaultDue = '',
		inPresent = false,
		readOnly = false,
		bulletStyle = 'check',
		appendLabel = '',
		onChange,
		onSaveNow,
		onActionCreated
	}: {
		value: string;
		mode: 'before' | 'during';
		meetingId: number;
		meetingTitle?: string;
		teamId: number;
		canCreateAction?: boolean;
		actionPeople?: { id: number; name: string }[];
		defaultDue?: string;
		inPresent?: boolean;
		readOnly?: boolean;
		bulletStyle?: 'check' | 'bullet';
		appendLabel?: string;
		onChange?: (nextMarkdown: string, immediate?: boolean) => void;
		onSaveNow?: () => void;
		onActionCreated?: () => void;
	} = $props();

	let blocks = $state<DocBlock[]>([]);
	let lastSynced = $state<string | null>(null);
	let focusedId = $state<string | null>(null);
	let inputRefs = new Map<string, HTMLTextAreaElement>();

	// Slash menu state
	let slashOpen = $state(false);
	let slashBlockId = $state<string | null>(null);
	let slashQuery = $state('');
	let slashLine = $state('');
	let slashStart = $state(0);
	let slashEnd = $state(0);
	let slashMenuRef: SlashMenu | null = $state(null);

	// Sync external value changes (e.g. meeting switch or initial load) without clobbering active typing.
	$effect(() => {
		if (value !== lastSynced) {
			blocks = parseMarkdownToBlocks(value);
			lastSynced = value;
		}
	});

	function handleBlockBlur(id: string) {
		if (slashOpen) return;
		focusedId = null;
		// Prune empty non-divider blocks on blur so cards stay clean and blank without stray placeholder bullets.
		const next = blocks.filter((b) => b.kind === 'divider' || b.text.trim() !== '');
		if (next.length !== blocks.length) {
			blocks = next;
		}
	}

	function emitChange(immediate = false) {
		const md = serializeBlocksToMarkdown(blocks);
		lastSynced = md;
		onChange?.(md, immediate);
	}

	function autoSize(el: HTMLTextAreaElement | null) {
		if (!el) return;
		el.style.height = 'auto';
		el.style.height = `${el.scrollHeight}px`;
	}

	function registerInput(el: HTMLTextAreaElement, id: string) {
		inputRefs.set(id, el);
		autoSize(el);
		return {
			update(newId: string) {
				if (newId !== id) {
					inputRefs.delete(id);
					id = newId;
					inputRefs.set(id, el);
				}
				autoSize(el);
			},
			destroy() {
				inputRefs.delete(id);
			}
		};
	}

	function focusBlock(id: string, caret: 'start' | 'end' | number = 'end') {
		focusedId = id;
		tick().then(() => {
			const el = inputRefs.get(id);
			if (!el) return;
			autoSize(el);
			el.focus();
			const len = el.value.length;
			const pos = caret === 'start' ? 0 : caret === 'end' ? len : Math.max(0, Math.min(len, caret));
			el.selectionStart = el.selectionEnd = pos;
		});
	}

	function detectSlash(block: DocBlock, el: HTMLTextAreaElement) {
		const pos = el.selectionStart;
		if (pos !== el.selectionEnd) {
			slashOpen = false;
			return;
		}
		const before = block.text.slice(0, pos);
		// Supports multi-word semantic queries like `/technical architecture` while closing on `/ `.
		const match = before.match(/(?:^|\s)\/([^\s/\n][^/\n]{0,38})?$/);
		if (match) {
			const q = match[1] ?? '';
			const offset = before.lastIndexOf('/' + q);
			slashBlockId = block.id;
			slashStart = offset;
			slashEnd = pos;
			slashQuery = q;
			slashLine = before.slice(0, offset).trim();
			slashOpen = true;
		} else {
			slashOpen = false;
		}
	}

	function closeSlash() {
		slashOpen = false;
		slashQuery = '';
		if (slashBlockId) {
			const el = inputRefs.get(slashBlockId);
			tick().then(() => el?.focus());
		}
	}

	function insertFromSlash(inserted: string) {
		const idx = blocks.findIndex((b) => b.id === slashBlockId);
		if (idx === -1) {
			slashOpen = false;
			return;
		}
		const b = blocks[idx];
		const before = b.text.slice(0, slashStart);
		const after = b.text.slice(slashEnd);
		const rest = (before + after).trimStart();
		slashOpen = false;
		slashQuery = '';

		// Formatting slash commands convert the block type directly!
		if (inserted === '- [ ] ') {
			blocks[idx] = { id: b.id, kind: 'check', checked: false, text: rest };
			emitChange();
			focusBlock(b.id, before.length);
			return;
		}
		if (inserted === '> ') {
			blocks[idx] = { id: b.id, kind: 'note', text: rest };
			emitChange();
			focusBlock(b.id, before.length);
			return;
		}
		if (inserted === '> **Decision:** ') {
			const nextText = `${before}**Decision:** ${after}`;
			blocks[idx] = { id: b.id, kind: 'note', text: nextText };
			emitChange();
			focusBlock(b.id, before.length + '**Decision:** '.length);
			return;
		}
		if (inserted === '### ') {
			blocks[idx] = { id: b.id, kind: 'heading', level: 3, text: rest };
			emitChange();
			focusBlock(b.id, before.length);
			return;
		}
		if (inserted === '\n---\n') {
			const nextIdBlock: DocBlock = { id: uid(), kind: mode === 'during' ? 'note' : 'check', checked: false, text: after.trim() } as DocBlock;
			if (!before.trim()) {
				blocks.splice(idx, 1, { id: uid(), kind: 'divider', text: '' }, nextIdBlock);
			} else {
				blocks[idx] = { ...b, text: before.trimEnd() } as DocBlock;
				blocks.splice(idx + 1, 0, { id: uid(), kind: 'divider', text: '' }, nextIdBlock);
			}
			emitChange();
			focusBlock(nextIdBlock.id, 'start');
			return;
		}

		// Standard inline insertion (action item link, Hub link, added-to-meetings link, timestamp, etc.)
		const nextText = before + inserted + after;
		blocks[idx] = { ...b, text: nextText } as DocBlock;
		emitChange(true);
		focusBlock(b.id, before.length + inserted.length);
	}

	function handleInput(idx: number, e: Event) {
		const el = e.currentTarget as HTMLTextAreaElement;
		const val = el.value;
		const b = blocks[idx];
		if (!b || b.kind === 'divider') return;

		// Markdown prefix shortcuts in plain text blocks
		if (b.kind === 'text') {
			let m: RegExpMatchArray | null;
			if ((m = val.match(/^[-*•]\s+(.*)$/))) {
				blocks[idx] = { id: b.id, kind: 'check', checked: false, text: m[1] };
				emitChange();
				focusBlock(b.id, m[1].length);
				return;
			}
			if ((m = val.match(/^>\s(.*)$/))) {
				blocks[idx] = { id: b.id, kind: 'note', text: m[1] };
				emitChange();
				focusBlock(b.id, m[1].length);
				return;
			}
			if ((m = val.match(/^(#{1,3})\s+(.*)$/))) {
				blocks[idx] = { id: b.id, kind: 'heading', level: m[1].length as 1 | 2 | 3, text: m[2] };
				emitChange();
				focusBlock(b.id, m[2].length);
				return;
			}
			if (/^---$/.test(val.trim())) {
				const below: DocBlock = { id: uid(), kind: mode === 'during' ? 'note' : 'check', checked: false, text: '' } as DocBlock;
				blocks.splice(idx, 1, { id: uid(), kind: 'divider', text: '' }, below);
				emitChange();
				focusBlock(below.id, 'start');
				return;
			}
		}

		blocks[idx] = { ...b, text: val } as DocBlock;
		autoSize(el);
		detectSlash(blocks[idx], el);
		emitChange();
	}

	function handlePaste(idx: number, e: ClipboardEvent) {
		const raw = e.clipboardData?.getData('text/plain');
		if (!raw || !raw.includes('\n')) return;
		e.preventDefault();
		const el = e.currentTarget as HTMLTextAreaElement;
		const b = blocks[idx];
		if (!b || b.kind === 'divider') return;
		const before = b.text.slice(0, el.selectionStart);
		const after = b.text.slice(el.selectionEnd);
		const pastedBlocks = parseMarkdownToBlocks(raw);
		if (!pastedBlocks.length) return;
		if (before.trim()) {
			blocks[idx] = { ...b, text: before + pastedBlocks[0].text } as DocBlock;
			const rest = pastedBlocks.slice(1);
			if (after.trim() && rest.length) {
				const last = rest[rest.length - 1];
				if (last.kind !== 'divider') last.text += after;
			}
			blocks.splice(idx + 1, 0, ...rest);
			const target = rest[rest.length - 1] ?? blocks[idx];
			emitChange(true);
			if (target.kind !== 'divider') focusBlock(target.id, 'end');
		} else {
			if (after.trim()) {
				const last = pastedBlocks[pastedBlocks.length - 1];
				if (last.kind !== 'divider') last.text += after;
			}
			blocks.splice(idx, 1, ...pastedBlocks);
			const target = pastedBlocks[pastedBlocks.length - 1];
			emitChange(true);
			if (target.kind !== 'divider') focusBlock(target.id, 'end');
		}
	}

	function handleKeydown(idx: number, e: KeyboardEvent) {
		if (slashOpen && slashMenuRef?.handleKey(e)) return;
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
			e.preventDefault();
			emitChange(true);
			onSaveNow?.();
			return;
		}

		const el = e.currentTarget as HTMLTextAreaElement;
		const b = blocks[idx];
		if (!b || b.kind === 'divider') return;
		const start = el.selectionStart;
		const end = el.selectionEnd;

		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			slashOpen = false;
			const before = b.text.slice(0, start);
			const after = b.text.slice(end);

			// Pressing Enter on an empty formatted block unwraps/toggles it nicely.
			if (!b.text.trim()) {
				if (b.kind === 'note') {
					blocks[idx] = { id: b.id, kind: 'check', checked: false, text: '' };
					emitChange();
					focusBlock(b.id, 'start');
					return;
				}
				if (b.kind === 'check' || b.kind === 'heading') {
					blocks[idx] = { id: b.id, kind: 'text', text: '' };
					emitChange();
					focusBlock(b.id, 'start');
					return;
				}
			}

			blocks[idx] = { ...b, text: before } as DocBlock;
			let nextBlock: DocBlock;
			if (mode === 'during') {
				nextBlock = { id: uid(), kind: 'note', text: after };
			} else if (b.kind === 'check' || b.kind === 'heading') {
				nextBlock = { id: uid(), kind: 'check', checked: false, text: after };
			} else if (b.kind === 'note') {
				nextBlock = { id: uid(), kind: 'note', text: after };
			} else {
				nextBlock = { id: uid(), kind: 'text', text: after };
			}
			blocks.splice(idx + 1, 0, nextBlock);
			emitChange();
			focusBlock(nextBlock.id, 'start');
			return;
		}

		if (e.key === 'Backspace' && start === 0 && end === 0) {
			if (b.kind !== 'text' && b.text.length > 0) {
				e.preventDefault();
				blocks[idx] = { id: b.id, kind: 'text', text: b.text };
				emitChange();
				focusBlock(b.id, 'start');
				return;
			}
			if (idx > 0) {
				e.preventDefault();
				const prev = blocks[idx - 1];
				if (prev.kind === 'divider') {
					blocks.splice(idx - 1, 1);
					emitChange();
					focusBlock(b.id, 'start');
					return;
				}
				const mergePos = prev.text.length;
				blocks[idx - 1] = { ...prev, text: prev.text + b.text } as DocBlock;
				blocks.splice(idx, 1);
				emitChange();
				focusBlock(prev.id, mergePos);
				return;
			}
		}

		if (e.key === 'ArrowUp' && start === 0 && end === 0 && idx > 0) {
			for (let j = idx - 1; j >= 0; j--) {
				if (blocks[j].kind !== 'divider') {
					e.preventDefault();
					focusBlock(blocks[j].id, 'end');
					return;
				}
			}
		}
		if (e.key === 'ArrowDown' && start === b.text.length && end === b.text.length && idx < blocks.length - 1) {
			for (let j = idx + 1; j < blocks.length; j++) {
				if (blocks[j].kind !== 'divider') {
					e.preventDefault();
					focusBlock(blocks[j].id, 'start');
					return;
				}
			}
		}
	}

	function toggleCheck(idx: number) {
		const b = blocks[idx];
		if (!b || b.kind !== 'check') return;
		blocks[idx] = { ...b, checked: !b.checked };
		emitChange(true);
	}

	function removeDivider(idx: number) {
		blocks.splice(idx, 1);
		if (!blocks.length) blocks = [{ id: uid(), kind: 'check', checked: false, text: '' }];
		emitChange(true);
	}

	function onBlockDisplayClick(b: DocBlock, e: MouseEvent) {
		if (readOnly) return;
		// Let clicks on actual Hub/web links navigate normally!
		if ((e.target as HTMLElement | null)?.closest('a')) return;
		focusBlock(b.id, 'end');
	}

	function appendAndFocusBottom() {
		const last = blocks[blocks.length - 1];
		if (last && last.kind !== 'divider' && !last.text.trim()) {
			focusBlock(last.id, 'end');
			return;
		}
		const nextBlock: DocBlock =
			mode === 'during'
				? { id: uid(), kind: 'note', text: '' }
				: { id: uid(), kind: 'check', checked: false, text: '' };
		blocks.push(nextBlock);
		focusBlock(nextBlock.id, 'start');
	}
</script>

<div class="doc-blocks" class:doc-present={inPresent}>
	{#each blocks as b, i (b.id)}
		{#if b.kind === 'divider'}
			<div class="doc-divider-row">
				<hr class="doc-divider" />
				<button type="button" class="doc-divider-del" title="Remove divider" onclick={() => removeDivider(i)}>×</button>
			</div>
		{:else if b.kind === 'check'}
			<div class="doc-row doc-check-row" class:done={bulletStyle === 'check' && b.checked}>
				{#if bulletStyle === 'check'}
					<input
						type="checkbox"
						class="doc-checkbox"
						checked={b.checked}
						disabled={readOnly}
						aria-label="Toggle agenda item"
						onchange={() => toggleCheck(i)}
					/>
				{:else}
					<span class="doc-bullet" aria-hidden="true">•</span>
				{/if}
				<div class="doc-cell">
					{#if !readOnly && focusedId === b.id}
						<textarea
							use:registerInput={b.id}
							rows={1}
							class="doc-input"
							class:done-text={bulletStyle === 'check' && b.checked}
							value={b.text}
							placeholder="Type item… (/ for commands)"
							oninput={(e) => handleInput(i, e)}
							onkeydown={(e) => handleKeydown(i, e)}
							onpaste={(e) => handlePaste(i, e)}
							onclick={(e) => detectSlash(b, e.currentTarget)}
							onblur={() => handleBlockBlur(b.id)}
						></textarea>
					{:else}
						<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
						<div class="doc-display" class:done-text={bulletStyle === 'check' && b.checked} class:is-empty={!b.text.trim()} onclick={(e) => onBlockDisplayClick(b, e)}>
							{#if b.text.trim()}
								{@html renderInline(b.text)}
							{:else if !readOnly}
								<span class="doc-placeholder">Type item… (/ for commands)</span>
							{/if}
						</div>
					{/if}
				</div>
			</div>
		{:else if b.kind === 'note'}
			<div class="doc-row doc-note-row">
				<div class="doc-cell">
					{#if focusedId === b.id}
						<textarea
							use:registerInput={b.id}
							rows={1}
							class="doc-input doc-note-input"
							value={b.text}
							placeholder="Meeting note… (type / for commands)"
							oninput={(e) => handleInput(i, e)}
							onkeydown={(e) => handleKeydown(i, e)}
							onpaste={(e) => handlePaste(i, e)}
							onclick={(e) => detectSlash(b, e.currentTarget)}
							onblur={() => handleBlockBlur(b.id)}
						></textarea>
					{:else}
						<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
						<div class="doc-display doc-note-display" class:is-empty={!b.text.trim()} onclick={(e) => onBlockDisplayClick(b, e)}>
							{#if b.text.trim()}
								{@html renderInline(b.text)}
							{:else}
								<span class="doc-placeholder">Meeting note… (type / for commands)</span>
							{/if}
						</div>
					{/if}
				</div>
			</div>
		{:else if b.kind === 'heading'}
			<div class="doc-row doc-heading-row" class:h1={b.level === 1} class:h2={b.level === 2} class:h3={b.level === 3}>
				<div class="doc-cell">
					{#if focusedId === b.id}
						<textarea
							use:registerInput={b.id}
							rows={1}
							class="doc-input doc-heading-input"
							value={b.text}
							placeholder="Heading…"
							oninput={(e) => handleInput(i, e)}
							onkeydown={(e) => handleKeydown(i, e)}
							onpaste={(e) => handlePaste(i, e)}
							onclick={(e) => detectSlash(b, e.currentTarget)}
							onblur={() => handleBlockBlur(b.id)}
						></textarea>
					{:else}
						<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
						<div class="doc-display doc-heading-display" onclick={(e) => onBlockDisplayClick(b, e)}>
							{#if b.text.trim()}
								{@html renderInline(b.text)}
							{:else}
								<span class="doc-placeholder">Heading…</span>
							{/if}
						</div>
					{/if}
				</div>
			</div>
		{:else}
			<div class="doc-row doc-text-row">
				<div class="doc-cell">
					{#if focusedId === b.id}
						<textarea
							use:registerInput={b.id}
							rows={1}
							class="doc-input"
							value={b.text}
							placeholder="Type anything, or / for commands…"
							oninput={(e) => handleInput(i, e)}
							onkeydown={(e) => handleKeydown(i, e)}
							onpaste={(e) => handlePaste(i, e)}
							onclick={(e) => detectSlash(b, e.currentTarget)}
							onblur={() => handleBlockBlur(b.id)}
						></textarea>
					{:else}
						<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
						<div class="doc-display" class:is-empty={!b.text.trim()} onclick={(e) => onBlockDisplayClick(b, e)}>
							{#if b.text.trim()}
								{@html renderInline(b.text)}
							{:else}
								<span class="doc-placeholder">Type anything, or / for commands…</span>
							{/if}
						</div>
					{/if}
				</div>
			</div>
		{/if}
	{/each}

	<!-- Clickable bottom area so clicking below the last line adds/focuses a new item, like Google Docs. -->
	{#if !readOnly}
		<button type="button" class="doc-append-zone" onclick={appendAndFocusBottom}>
			{appendLabel || (mode === 'during' ? '+ Add blue meeting note (or press Enter under any item · / for commands)' : '+ Add agenda item (or type / for commands)')}
		</button>
	{/if}
</div>

<SlashMenu
	bind:this={slashMenuRef}
	open={slashOpen}
	query={slashQuery}
	{meetingId}
	{meetingTitle}
	currentLine={slashLine}
	{teamId}
	{canCreateAction}
	{actionPeople}
	{defaultDue}
	{mode}
	onInsert={insertFromSlash}
	onClose={closeSlash}
	{onActionCreated}
/>

<style>
	.doc-blocks {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 0.98rem;
		line-height: 1.55;
	}
	.doc-blocks.doc-present {
		font-size: var(--present-size, 1.35rem);
		line-height: 1.62;
		gap: 10px;
	}
	.doc-row {
		display: flex;
		align-items: flex-start;
		gap: 0.65em;
		border-radius: 8px;
		transition: background-color 0.12s ease;
	}
	.doc-cell {
		flex: 1 1 auto;
		min-width: 0;
	}
	.doc-bullet {
		flex: 0 0 auto;
		width: 1em;
		text-align: center;
		color: var(--muted);
		font-weight: 700;
		user-select: none;
	}
	.doc-checkbox {
		appearance: none;
		-webkit-appearance: none;
		flex: 0 0 auto;
		width: 1.05em;
		height: 1.05em;
		margin-top: 0.28em;
		border-radius: 50%;
		border: 1.5px solid color-mix(in srgb, var(--muted) 55%, var(--line));
		background: transparent;
		cursor: pointer;
		position: relative;
		transition: background-color 0.16s ease, border-color 0.16s ease, transform 0.12s ease;
	}
	.doc-checkbox:hover {
		border-color: var(--fg);
		background: color-mix(in srgb, var(--fg) 6%, transparent);
	}
	.doc-checkbox:checked {
		background: color-mix(in srgb, var(--good, #34d399) 22%, var(--surface));
		border-color: color-mix(in srgb, var(--good, #34d399) 65%, var(--line));
	}
	.doc-checkbox:checked::after {
		content: '';
		position: absolute;
		left: 0.31em;
		top: 0.13em;
		width: 0.25em;
		height: 0.5em;
		border: solid var(--good, #34d399);
		border-width: 0 1.8px 1.8px 0;
		transform: rotate(42deg);
	}
	.doc-input,
	.doc-display {
		display: block;
		width: 100%;
		margin: 0;
		padding: 2px 4px;
		font: inherit;
		line-height: inherit;
		color: inherit;
		word-break: break-word;
		border-radius: 6px;
	}
	.doc-input {
		background: transparent;
		border: 0;
		outline: none;
		resize: none;
		overflow: hidden;
		box-shadow: none;
	}
	.doc-display {
		cursor: text;
		min-height: 1.55em;
	}
	.doc-display:hover {
		background: color-mix(in srgb, var(--raised) 50%, transparent);
	}
	.doc-display :global(a) {
		color: var(--blue, #60a5fa);
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.doc-display :global(code) {
		font-family: var(--mono);
		font-size: 0.9em;
		padding: 1px 5px;
		border-radius: 4px;
		background: var(--raised);
	}
	.done-text {
		text-decoration: line-through;
		text-decoration-color: color-mix(in srgb, var(--muted) 55%, transparent);
		color: var(--muted);
		opacity: 0.68;
	}
	.doc-placeholder {
		color: var(--muted);
		opacity: 0.6;
	}
	.doc-note-row {
		margin-left: 1.55em;
		padding: 5px 12px;
		border-left: 3px solid var(--blue, #60a5fa);
		background: color-mix(in srgb, var(--blue-surface, rgba(59, 130, 246, 0.12)) 65%, transparent);
		color: color-mix(in srgb, var(--blue, #60a5fa) 62%, var(--fg));
		border-radius: 0 8px 8px 0;
	}
	.doc-note-input,
	.doc-note-display {
		color: inherit;
	}
	.doc-heading-row {
		margin-top: 0.55em;
		font-weight: 700;
	}
	.doc-heading-row.h1 {
		font-size: 1.35em;
	}
	.doc-heading-row.h2 {
		font-size: 1.2em;
	}
	.doc-heading-row.h3 {
		font-size: 1.08em;
	}
	.doc-divider-row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 0;
	}
	.doc-divider {
		flex: 1 1 auto;
		border: 0;
		border-top: 1px solid var(--line);
		margin: 0;
	}
	.doc-divider-del {
		border: 0;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
		opacity: 0.45;
		font-size: 1rem;
		padding: 0 4px;
	}
	.doc-divider-del:hover {
		opacity: 1;
		color: var(--fg);
	}
	.doc-append-zone {
		margin-top: 6px;
		padding: 8px 6px;
		text-align: left;
		border: 0;
		background: transparent;
		color: var(--muted);
		font: 400 0.84rem/1.4 var(--sans);
		opacity: 0.72;
		cursor: text;
		border-radius: 8px;
		transition: opacity 0.14s ease, background-color 0.14s ease;
	}
	.doc-append-zone:hover {
		opacity: 1;
		background: color-mix(in srgb, var(--raised) 40%, transparent);
	}
</style>
