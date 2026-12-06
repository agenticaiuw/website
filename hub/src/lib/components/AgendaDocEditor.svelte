<script lang="ts">
	import { tick } from 'svelte';
	import { parseMarkdownToBlocks as parseBlocks, serializeBlocksToMarkdown, type DocBlock } from '$lib/agenda-blocks';
	import { renderInline } from '$lib/markdown';
	import SlashMenu from './SlashMenu.svelte';

	export type { DocBlock };

	let nextId = 1;
	const uid = () => `b${nextId++}`;
	const parseMarkdownToBlocks = (src: string) => parseBlocks(src, uid);

	/** Render inline Markdown to HTML (preserving newlines as <br>) with non-editable clickable links. */
	function renderRichHtml(md: string): string {
		if (!md) return '';
		// Add a zero-width space after every non-editable <a> so Safari/WebKit always places the caret
		// immediately after a trailing link instead of jumping to the far right edge of the block.
		return md
			.replace(/\r\n?/g, '\n')
			.split('\n')
			.map((line) =>
				renderInline(line)
					.replace(/<a /g, '<a contenteditable="false" ')
					.replace(/<\/a>/g, '</a>\u200b')
			)
			.join('<br>');
	}

	/** Serialize a contenteditable block's DOM nodes back to clean inline Markdown, preserving line breaks. */
	function nodeToMarkdown(node: Node): string {
		if (node.nodeType === Node.TEXT_NODE) {
			return (node.textContent ?? '').replace(/\u200b/g, '').replace(/\u00a0/g, ' ');
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return '';
		const el = node as HTMLElement;
		const tag = el.tagName.toLowerCase();
		if (tag === 'br') {
			return el.hasAttribute('data-sentinel') ? '' : '\n';
		}
		if (tag === 'div' || tag === 'p') {
			// Browsers wrap Shift+Enter/pasted lines in <div> or <p>; an empty <div><br></div> is one line break.
			const children = Array.from(el.childNodes);
			const onlyBr = children.length === 1 && children[0].nodeType === Node.ELEMENT_NODE && (children[0] as HTMLElement).tagName.toLowerCase() === 'br';
			return onlyBr ? '' : children.map(nodeToMarkdown).join('');
		}
		const inner = Array.from(el.childNodes).map(nodeToMarkdown).join('');
		if (tag === 'a') {
			const href = el.getAttribute('href') ?? '';
			if (!href) return inner;
			const label = inner.trim();
			return label && label !== href ? `[${label}](${href})` : href;
		}
		if (tag === 'strong' || tag === 'b') {
			return inner.trim() ? `**${inner}**` : inner;
		}
		if (tag === 'code') {
			return inner.trim() ? `\`${inner}\`` : inner;
		}
		return inner;
	}

	function domToMarkdown(el: HTMLElement): string {
		const children = Array.from(el.childNodes);
		let out = '';
		for (let i = 0; i < children.length; i++) {
			const child = children[i];
			const isBlockEl =
				child.nodeType === Node.ELEMENT_NODE &&
				['div', 'p'].includes((child as HTMLElement).tagName.toLowerCase());
			if (isBlockEl && i > 0 && !out.endsWith('\n')) {
				out += '\n';
			}
			// Ignore a single browser-appended trailing <br> at the end of a contenteditable block.
			if (
				i === children.length - 1 &&
				child.nodeType === Node.ELEMENT_NODE &&
				(child as HTMLElement).tagName.toLowerCase() === 'br'
			) {
				continue;
			}
			out += nodeToMarkdown(child);
		}
		return out.replace(/\r\n?/g, '\n');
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
	let blockEls = new Map<string, HTMLElement>();
	let docRoot: HTMLElement | null = null;
	let movingFocus = false;

	// Slash menu state
	let slashOpen = $state(false);
	let slashBlockId = $state<string | null>(null);
	let slashQuery = $state('');
	let slashLine = $state('');
	let slashNode: Text | null = null;
	let slashStart = 0;
	let slashEnd = 0;
	let slashMenuRef: SlashMenu | null = $state(null);

	// Sync external value changes (initial load or meeting switch) without clobbering active typing.
	$effect(() => {
		if (value !== lastSynced) {
			blocks = parseMarkdownToBlocks(value);
			lastSynced = value;
		}
	});

	function emitChange(immediate = false) {
		const md = serializeBlocksToMarkdown(blocks);
		lastSynced = md;
		onChange?.(md, immediate);
	}

	/** Svelte action that binds a contenteditable element and hydrates its rich HTML without jumping the caret. */
	function richBlock(el: HTMLElement, params: { id: string; text: string }) {
		let curId = params.id;
		let curText = params.text;
		blockEls.set(curId, el);
		el.innerHTML = renderRichHtml(curText);
		return {
			update(next: { id: string; text: string }) {
				if (next.id !== curId) {
					blockEls.delete(curId);
					curId = next.id;
					blockEls.set(curId, el);
				}
				if (next.text !== curText && document.activeElement !== el) {
					curText = next.text;
					el.innerHTML = renderRichHtml(curText);
				} else {
					curText = next.text;
				}
			},
			destroy() {
				blockEls.delete(curId);
			}
		};
	}

	function placeCaret(el: HTMLElement, at: 'start' | 'end' = 'end') {
		el.focus();
		const sel = window.getSelection();
		if (!sel) return;
		const range = document.createRange();
		range.selectNodeContents(el);
		range.collapse(at === 'start');
		sel.removeAllRanges();
		sel.addRange(range);
	}

	function focusBlock(id: string, at: 'start' | 'end' = 'end') {
		movingFocus = true;
		tick().then(() => {
			const el = blockEls.get(id);
			if (el) placeCaret(el, at);
			movingFocus = false;
		});
	}

	function isCaretAtStart(el: HTMLElement): boolean {
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
		const range = sel.getRangeAt(0);
		const pre = document.createRange();
		pre.selectNodeContents(el);
		pre.setEnd(range.startContainer, range.startOffset);
		if (pre.toString().replace(/\u200b/g, '').length > 0) return false;
		const frag = pre.cloneContents();
		return !frag.querySelector('br, a');
	}

	function isCaretAtEnd(el: HTMLElement): boolean {
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
		const range = sel.getRangeAt(0);
		const post = document.createRange();
		post.selectNodeContents(el);
		post.setStart(range.endContainer, range.endOffset);
		if (post.toString().replace(/\u200b/g, '').length > 0) return false;
		const frag = post.cloneContents();
		if (frag.querySelector('a')) return false;
		const brs = Array.from(frag.querySelectorAll('br')).filter((b) => !b.hasAttribute('data-sentinel'));
		return brs.length === 0;
	}

	function detectSlash(blockId: string, el: HTMLElement) {
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
		const anchor = sel.anchorNode;
		if (!anchor || anchor.nodeType !== Node.TEXT_NODE || !el.contains(anchor)) return;
		const textNode = anchor as Text;
		const pos = sel.anchorOffset;
		const before = (textNode.textContent ?? '').slice(0, pos);
		// Trigger on a bare `/` at the start of a line, right after whitespace, or right after a link/line-break sentinel.
		if (!/(?:^|[\s\u200b])\/$/.test(before)) return;
		const offset = pos - 1;
		// Strip the trigger `/` immediately so the agenda text stays clean while typing in the slash popup textbox.
		const fullText = textNode.textContent ?? '';
		textNode.textContent = fullText.slice(0, offset) + fullText.slice(pos);
		const idx = blocks.findIndex((x) => x.id === blockId);
		const thisMd = domToMarkdown(el).trim();
		if (idx !== -1 && blocks[idx].kind !== 'divider') {
			blocks[idx] = { ...blocks[idx], text: domToMarkdown(el) } as DocBlock;
		}
		let parentLine = '';
		if (idx > 0 && blocks[idx]?.kind === 'note') {
			for (let j = idx - 1; j >= 0; j--) {
				if (blocks[j].kind !== 'note' && blocks[j].kind !== 'divider') {
					parentLine = blocks[j].text.trim();
					break;
				}
			}
		}
		slashBlockId = blockId;
		slashNode = textNode;
		slashStart = offset;
		slashEnd = offset;
		slashQuery = '';
		slashLine = parentLine ? `${parentLine}\n${thisMd}` : thisMd;
		slashOpen = true;
	}

	function closeSlash() {
		slashOpen = false;
		slashQuery = '';
		if (slashBlockId) {
			const el = blockEls.get(slashBlockId);
			const node = slashNode;
			const offset = slashStart;
			movingFocus = true;
			tick().then(() => {
				if (el) {
					el.focus();
					const sel = window.getSelection();
					if (sel && node && el.contains(node)) {
						const range = document.createRange();
						const clamped = Math.min(offset, (node.textContent ?? '').length);
						range.setStart(node, clamped);
						range.collapse(true);
						sel.removeAllRanges();
						sel.addRange(range);
					}
				}
				movingFocus = false;
			});
		}
	}

	function insertFromSlash(inserted: string) {
		const idx = blocks.findIndex((b) => b.id === slashBlockId);
		const el = slashBlockId ? blockEls.get(slashBlockId) : null;
		slashOpen = false;
		slashQuery = '';
		if (idx === -1 || !el) return;

		const b = blocks[idx];

		// Remove the `/query` slice from the live text node first.
		if (slashNode && el.contains(slashNode)) {
			const txt = slashNode.textContent ?? '';
			slashNode.textContent = txt.slice(0, slashStart) + txt.slice(slashEnd);
		}

		// Formatting slash commands convert the block type directly!
		if (inserted === '- ') {
			const md = domToMarkdown(el).trimStart();
			const prev = idx > 0 ? blocks[idx - 1] : null;
			const indent: 0 | 1 | 2 =
				prev?.kind === 'bullet' ? prev.indent : prev?.kind === 'check' ? 1 : 0;
			blocks[idx] = { id: b.id, kind: 'bullet', indent, text: md };
			emitChange();
			focusBlock(b.id, 'end');
			return;
		}
		if (inserted === '- [ ] ') {
			const md = domToMarkdown(el).trimStart();
			blocks[idx] = { id: b.id, kind: 'check', checked: false, text: md };
			emitChange();
			focusBlock(b.id, 'end');
			return;
		}
		if (inserted === '> ') {
			const md = domToMarkdown(el).trimStart();
			blocks[idx] = { id: b.id, kind: 'note', text: md };
			emitChange();
			focusBlock(b.id, 'end');
			return;
		}
		if (inserted === '> **Decision:** ') {
			const md = domToMarkdown(el).trimStart();
			const nextMd = `**Decision:** ${md}`;
			blocks[idx] = { id: b.id, kind: 'note', text: nextMd };
			tick().then(() => {
				const targetEl = blockEls.get(b.id);
				if (targetEl) {
					targetEl.innerHTML = renderRichHtml(nextMd);
					placeCaret(targetEl, 'end');
				}
			});
			emitChange(true);
			return;
		}
		if (inserted === '### ') {
			const md = domToMarkdown(el).trimStart();
			blocks[idx] = { id: b.id, kind: 'heading', level: 3, text: md };
			emitChange();
			focusBlock(b.id, 'end');
			return;
		}
		if (inserted === '\n---\n') {
			const md = domToMarkdown(el).trim();
			const below: DocBlock =
				mode === 'during'
					? { id: uid(), kind: 'note', text: '' }
					: { id: uid(), kind: 'check', checked: false, text: '' };
			if (!md) {
				blocks.splice(idx, 1, { id: uid(), kind: 'divider', text: '' }, below);
			} else {
				blocks[idx] = { ...b, text: md } as DocBlock;
				blocks.splice(idx + 1, 0, { id: uid(), kind: 'divider', text: '' }, below);
			}
			emitChange(true);
			focusBlock(below.id, 'start');
			return;
		}

		// Inline rich insertion: render inserted Markdown as real styled DOM nodes (links, bold, etc.) right at the caret!
		const temp = document.createElement('span');
		temp.innerHTML = renderRichHtml(inserted.trimEnd());
		const frag = document.createDocumentFragment();
		let lastInserted: Node | null = null;
		while (temp.firstChild) {
			lastInserted = temp.firstChild;
			frag.appendChild(lastInserted);
		}
		// Ensure a trailing space node after links so typing continues cleanly outside the <a>.
		const trailing = document.createTextNode('\u00a0');
		frag.appendChild(trailing);

		if (slashNode && el.contains(slashNode)) {
			const afterText = (slashNode.textContent ?? '').slice(slashStart);
			slashNode.textContent = (slashNode.textContent ?? '').slice(0, slashStart);
			const parent = slashNode.parentNode!;
			const afterNode = afterText ? document.createTextNode(afterText) : null;
			const nextSib = slashNode.nextSibling;
			parent.insertBefore(frag, nextSib);
			if (afterNode) parent.insertBefore(afterNode, nextSib);
		} else {
			el.appendChild(frag);
		}

		const nextMd = domToMarkdown(el);
		blocks[idx] = { ...b, text: nextMd } as DocBlock;
		emitChange(true);

		movingFocus = true;
		tick().then(() => {
			el.focus();
			const sel = window.getSelection();
			if (sel) {
				const range = document.createRange();
				range.setStart(trailing, trailing.length);
				range.collapse(true);
				sel.removeAllRanges();
				sel.addRange(range);
			}
			movingFocus = false;
		});
	}

	function handleInput(idx: number, e: Event) {
		const el = e.currentTarget as HTMLElement;
		const b = blocks[idx];
		if (!b || b.kind === 'divider') return;

		const rawText = (el.textContent ?? '').replace(/\u00a0/g, ' ');
		// Prefix shortcuts in plain text or empty check blocks (converts immediately with no raw symbols).
		if (b.kind === 'check' && /^[-*•]\s+$/.test(rawText)) {
			const prev = idx > 0 ? blocks[idx - 1] : null;
			const indent: 0 | 1 | 2 =
				prev?.kind === 'bullet' ? prev.indent : prev?.kind === 'check' ? 1 : 0;
			blocks[idx] = { id: b.id, kind: 'bullet', indent, text: '' };
			tick().then(() => {
				const targetEl = blockEls.get(b.id);
				if (targetEl) {
					targetEl.innerHTML = '';
					placeCaret(targetEl, 'start');
				}
			});
			emitChange();
			return;
		}
		if (b.kind === 'text') {
			let m: RegExpMatchArray | null;
			if ((m = rawText.match(/^\[ ?\]\s+(.*)$/))) {
				blocks[idx] = { id: b.id, kind: 'check', checked: false, text: m[1] };
				tick().then(() => {
					const targetEl = blockEls.get(b.id);
					if (targetEl) {
						targetEl.innerHTML = renderRichHtml(m![1]);
						placeCaret(targetEl, 'end');
					}
				});
				emitChange();
				return;
			}
			if ((m = rawText.match(/^[-*•]\s+(.*)$/))) {
				blocks[idx] = { id: b.id, kind: 'bullet', indent: 0, text: m[1] };
				tick().then(() => {
					const targetEl = blockEls.get(b.id);
					if (targetEl) {
						targetEl.innerHTML = renderRichHtml(m![1]);
						placeCaret(targetEl, 'end');
					}
				});
				emitChange();
				return;
			}
			if ((m = rawText.match(/^>\s(.*)$/))) {
				blocks[idx] = { id: b.id, kind: 'note', text: m[1] };
				tick().then(() => {
					const targetEl = blockEls.get(b.id);
					if (targetEl) {
						targetEl.innerHTML = renderRichHtml(m![1]);
						placeCaret(targetEl, 'end');
					}
				});
				emitChange();
				return;
			}
			if ((m = rawText.match(/^(#{1,3})\s+(.*)$/))) {
				blocks[idx] = { id: b.id, kind: 'heading', level: m[1].length as 1 | 2 | 3, text: m[2] };
				tick().then(() => {
					const targetEl = blockEls.get(b.id);
					if (targetEl) {
						targetEl.innerHTML = renderRichHtml(m![2]);
						placeCaret(targetEl, 'end');
					}
				});
				emitChange();
				return;
			}
			if (/^---$/.test(rawText.trim())) {
				const below: DocBlock =
					mode === 'during'
						? { id: uid(), kind: 'note', text: '' }
						: { id: uid(), kind: 'check', checked: false, text: '' };
				blocks.splice(idx, 1, { id: uid(), kind: 'divider', text: '' }, below);
				emitChange();
				focusBlock(below.id, 'start');
				return;
			}
		}

		blocks[idx] = { ...b, text: domToMarkdown(el) } as DocBlock;
		detectSlash(b.id, el);
		emitChange();
	}

	function handlePaste(idx: number, e: ClipboardEvent) {
		const raw = e.clipboardData?.getData('text/plain');
		if (!raw) return;
		e.preventDefault();
		const el = e.currentTarget as HTMLElement;
		const b = blocks[idx];
		if (!b || b.kind === 'divider') return;

		if (!raw.includes('\n')) {
			document.execCommand('insertText', false, raw);
			blocks[idx] = { ...b, text: domToMarkdown(el) } as DocBlock;
			emitChange(true);
			return;
		}

		const pastedBlocks = parseMarkdownToBlocks(raw);
		if (!pastedBlocks.length) return;
		const existing = domToMarkdown(el).trim();
		if (existing) {
			blocks.splice(idx + 1, 0, ...pastedBlocks);
		} else {
			blocks.splice(idx, 1, ...pastedBlocks);
		}
		const last = pastedBlocks[pastedBlocks.length - 1];
		emitChange(true);
		if (last.kind !== 'divider') focusBlock(last.id, 'end');
	}

	function handleKeydown(idx: number, e: KeyboardEvent) {
		if (slashOpen && slashMenuRef?.handleKey(e)) return;
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
			e.preventDefault();
			emitChange(true);
			onSaveNow?.();
			return;
		}

		const el = e.currentTarget as HTMLElement;
		const b = blocks[idx];
		if (!b || b.kind === 'divider') return;

		if (e.key === 'Tab') {
			e.preventDefault();
			const currentMd = domToMarkdown(el);
			if (e.shiftKey) {
				if (b.kind === 'bullet') {
					if (b.indent > 0) {
						blocks[idx] = { ...b, indent: (b.indent - 1) as 0 | 1 | 2, text: currentMd };
					} else {
						blocks[idx] = { id: b.id, kind: 'check', checked: false, text: currentMd };
					}
					emitChange();
					focusBlock(b.id, 'end');
				}
			} else {
				if (b.kind === 'bullet') {
					if (b.indent < 2) {
						blocks[idx] = { ...b, indent: (b.indent + 1) as 0 | 1 | 2, text: currentMd };
						emitChange();
						focusBlock(b.id, 'end');
					}
				} else if (b.kind === 'check' || b.kind === 'text') {
					const prev = idx > 0 ? blocks[idx - 1] : null;
					const indent: 0 | 1 | 2 = prev?.kind === 'bullet' ? (Math.min(2, prev.indent + 1) as 0 | 1 | 2) : prev?.kind === 'check' ? 1 : 0;
					blocks[idx] = { id: b.id, kind: 'bullet', indent, text: currentMd };
					emitChange();
					focusBlock(b.id, 'end');
				}
			}
			return;
		}

		if (e.key === 'Enter' && e.shiftKey) {
			e.preventDefault();
			slashOpen = false;
			const sel = window.getSelection();
			if (sel && sel.rangeCount) {
				const range = sel.getRangeAt(0);
				range.deleteContents();
				const br = document.createElement('br');
				range.insertNode(br);
				const nextRange = document.createRange();
				nextRange.setStartAfter(br);
				nextRange.collapse(true);
				// WebKit/Safari needs a trailing sentinel <br> when a line break is inserted at the very end so the caret moves down visibly.
				const post = document.createRange();
				post.selectNodeContents(el);
				post.setStartAfter(br);
				const hasAfter = post.toString().replace(/\u200b/g, '').length > 0 || !!post.cloneContents().querySelector('br, a');
				if (!hasAfter) {
					const sentinel = document.createElement('br');
					sentinel.setAttribute('data-sentinel', '1');
					br.after(sentinel);
				}
				sel.removeAllRanges();
				sel.addRange(nextRange);
			}
			blocks[idx] = { ...b, text: domToMarkdown(el) } as DocBlock;
			emitChange();
			return;
		}

		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			slashOpen = false;
			const currentMd = domToMarkdown(el);

			if (!currentMd.trim()) {
				if (b.kind === 'bullet') {
					if (b.indent > 0) {
						blocks[idx] = { ...b, indent: (b.indent - 1) as 0 | 1 | 2, text: '' };
					} else {
						blocks[idx] = mode === 'during'
							? { id: b.id, kind: 'note', text: '' }
							: { id: b.id, kind: 'check', checked: false, text: '' };
					}
					emitChange();
					focusBlock(b.id, 'start');
					return;
				}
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

			// Extract any DOM content after the caret so Enter splits the line cleanly like Google Docs.
			let afterMd = '';
			const sel = window.getSelection();
			if (sel && sel.rangeCount) {
				const r = sel.getRangeAt(0);
				const tail = document.createRange();
				tail.selectNodeContents(el);
				tail.setStart(r.endContainer, r.endOffset);
				const frag = tail.extractContents();
				const holder = document.createElement('div');
				holder.appendChild(frag);
				afterMd = domToMarkdown(holder).trim();
			}

			blocks[idx] = { ...b, text: domToMarkdown(el).trimEnd() } as DocBlock;
			let nextBlock: DocBlock;
			if (b.kind === 'bullet') {
				nextBlock = { id: uid(), kind: 'bullet', indent: b.indent, text: afterMd };
			} else if (mode === 'during') {
				nextBlock = { id: uid(), kind: 'note', text: afterMd };
			} else if (b.kind === 'check' || b.kind === 'heading') {
				nextBlock = { id: uid(), kind: 'check', checked: false, text: afterMd };
			} else if (b.kind === 'note') {
				nextBlock = { id: uid(), kind: 'note', text: afterMd };
			} else {
				nextBlock = { id: uid(), kind: 'text', text: afterMd };
			}
			blocks.splice(idx + 1, 0, nextBlock);
			emitChange();
			focusBlock(nextBlock.id, 'start');
			return;
		}

		if (e.key === 'Backspace' && isCaretAtStart(el)) {
			const currentMd = domToMarkdown(el);
			if (b.kind === 'bullet' && b.indent > 0) {
				e.preventDefault();
				blocks[idx] = { ...b, indent: (b.indent - 1) as 0 | 1 | 2, text: currentMd };
				emitChange();
				focusBlock(b.id, 'start');
				return;
			}
			if (b.kind !== 'text' && currentMd.trim().length > 0) {
				e.preventDefault();
				blocks[idx] = { id: b.id, kind: 'text', text: currentMd };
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
				const merged = prev.text && currentMd ? `${prev.text} ${currentMd}` : prev.text || currentMd;
				blocks[idx - 1] = { ...prev, text: merged } as DocBlock;
				blocks.splice(idx, 1);
				emitChange();
				tick().then(() => {
					const prevEl = blockEls.get(prev.id);
					if (prevEl) {
						prevEl.innerHTML = renderRichHtml(merged);
						placeCaret(prevEl, 'end');
					}
				});
				return;
			}
		}

		if (e.key === 'ArrowUp' && isCaretAtStart(el) && idx > 0) {
			for (let j = idx - 1; j >= 0; j--) {
				if (blocks[j].kind !== 'divider') {
					e.preventDefault();
					focusBlock(blocks[j].id, 'end');
					return;
				}
			}
		}
		if (e.key === 'ArrowDown' && isCaretAtEnd(el) && idx < blocks.length - 1) {
			for (let j = idx + 1; j < blocks.length; j++) {
				if (blocks[j].kind !== 'divider') {
					e.preventDefault();
					focusBlock(blocks[j].id, 'start');
					return;
				}
			}
		}
	}

	function handleBlur(e: FocusEvent) {
		if (slashOpen || movingFocus) return;
		const nextTarget = e.relatedTarget as Node | null;
		if (nextTarget && docRoot?.contains(nextTarget)) return;
		const activeEl = document.activeElement;
		const next = blocks.filter((b) => {
			if (b.kind === 'divider' || b.text.trim() !== '') return true;
			return activeEl != null && blockEls.get(b.id) === activeEl;
		});
		if (next.length !== blocks.length) {
			blocks = next;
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
		emitChange(true);
	}

	function appendAndFocusBottom() {
		const last = blocks[blocks.length - 1];
		if (last && last.kind !== 'divider' && !last.text.trim()) {
			focusBlock(last.id, 'end');
			return;
		}
		const nextBlock: DocBlock =
			bulletStyle === 'bullet'
				? { id: uid(), kind: 'bullet', indent: 0, text: '' }
				: mode === 'during'
					? { id: uid(), kind: 'note', text: '' }
					: { id: uid(), kind: 'check', checked: false, text: '' };
		blocks.push(nextBlock);
		focusBlock(nextBlock.id, 'start');
	}
</script>

<div class="doc-blocks" class:doc-present={inPresent} bind:this={docRoot}>
	{#each blocks as b, i (b.id)}
		{#if b.kind === 'divider'}
			<div class="doc-divider-row">
				<hr class="doc-divider" />
				{#if !readOnly}
					<button type="button" class="doc-divider-del" title="Remove divider" onclick={() => removeDivider(i)}>×</button>
				{/if}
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
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						class="doc-rich"
						class:done-text={bulletStyle === 'check' && b.checked}
						contenteditable={!readOnly}
						spellcheck="true"
						data-placeholder="Agenda item (type / for options)"
						use:richBlock={{ id: b.id, text: b.text }}
						oninput={(e) => handleInput(i, e)}
						onkeydown={(e) => handleKeydown(i, e)}
						onpaste={(e) => handlePaste(i, e)}
						onblur={handleBlur}
					></div>
				</div>
			</div>
		{:else if b.kind === 'bullet'}
			<div class="doc-row doc-bullet-row" style="margin-left: {b.indent * 1.45}em">
				<span class="doc-bullet" aria-hidden="true">{b.indent === 0 ? '•' : b.indent === 1 ? '◦' : '▪'}</span>
				<div class="doc-cell">
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						class="doc-rich"
						contenteditable={!readOnly}
						spellcheck="true"
						data-placeholder="Bullet point (Tab to indent, / for options)"
						use:richBlock={{ id: b.id, text: b.text }}
						oninput={(e) => handleInput(i, e)}
						onkeydown={(e) => handleKeydown(i, e)}
						onpaste={(e) => handlePaste(i, e)}
						onblur={handleBlur}
					></div>
				</div>
			</div>
		{:else if b.kind === 'note'}
			<div class="doc-row doc-note-row">
				<div class="doc-cell">
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						class="doc-rich doc-note-rich"
						contenteditable={!readOnly}
						spellcheck="true"
						data-placeholder="Note (type / for options)"
						use:richBlock={{ id: b.id, text: b.text }}
						oninput={(e) => handleInput(i, e)}
						onkeydown={(e) => handleKeydown(i, e)}
						onpaste={(e) => handlePaste(i, e)}
						onblur={handleBlur}
					></div>
				</div>
			</div>
		{:else if b.kind === 'heading'}
			<div class="doc-row doc-heading-row" class:h1={b.level === 1} class:h2={b.level === 2} class:h3={b.level === 3}>
				<div class="doc-cell">
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						class="doc-rich"
						contenteditable={!readOnly}
						spellcheck="true"
						data-placeholder="Heading…"
						use:richBlock={{ id: b.id, text: b.text }}
						oninput={(e) => handleInput(i, e)}
						onkeydown={(e) => handleKeydown(i, e)}
						onpaste={(e) => handlePaste(i, e)}
						onblur={handleBlur}
					></div>
				</div>
			</div>
		{:else}
			<div class="doc-row doc-text-row">
				<div class="doc-cell">
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						class="doc-rich"
						contenteditable={!readOnly}
						spellcheck="true"
						data-placeholder="Type here (type / for options)"
						use:richBlock={{ id: b.id, text: b.text }}
						oninput={(e) => handleInput(i, e)}
						onkeydown={(e) => handleKeydown(i, e)}
						onpaste={(e) => handlePaste(i, e)}
						onblur={handleBlur}
					></div>
				</div>
			</div>
		{/if}
	{/each}

	{#if !readOnly}
		<button type="button" class="doc-append-zone" onclick={appendAndFocusBottom}>
			{appendLabel || (mode === 'during' ? '+ Add a note' : '+ Add agenda item')}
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
		transition: background-color 0.16s ease, border-color 0.16s ease;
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
	.doc-rich {
		display: block;
		width: 100%;
		min-height: 1.55em;
		margin: 0;
		padding: 2px 4px;
		font: inherit;
		line-height: inherit;
		color: inherit;
		word-break: break-word;
		border-radius: 6px;
		outline: none;
		cursor: text;
	}
	.doc-rich:empty::before {
		content: attr(data-placeholder);
		color: var(--muted);
		opacity: 0.55;
		pointer-events: none;
	}
	.doc-rich :global(a) {
		color: var(--blue, #60a5fa);
		text-decoration: underline;
		text-underline-offset: 2px;
		cursor: pointer;
	}
	.doc-rich :global(code) {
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
	.doc-note-row {
		margin-left: 1.55em;
		padding: 5px 12px;
		border-left: 3px solid var(--blue, #60a5fa);
		background: color-mix(in srgb, var(--blue-surface, rgba(59, 130, 246, 0.12)) 65%, transparent);
		color: color-mix(in srgb, var(--blue, #60a5fa) 62%, var(--fg));
		border-radius: 0 8px 8px 0;
	}
	.doc-note-rich {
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
		margin-top: 4px;
		padding: 6px 6px;
		text-align: left;
		border: 0;
		background: transparent;
		color: var(--muted);
		font: 400 0.84rem/1.4 var(--sans);
		opacity: 0.65;
		cursor: text;
		border-radius: 8px;
		transition: opacity 0.14s ease, background-color 0.14s ease;
	}
	.doc-append-zone:hover {
		opacity: 1;
		background: color-mix(in srgb, var(--raised) 40%, transparent);
	}
</style>
