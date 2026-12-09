<script lang="ts">
	import { mount, onDestroy, onMount, tick, unmount } from 'svelte';
	import { Editor, Node } from '@tiptap/core';
	import { DOMSerializer } from '@tiptap/pm/model';
	import { TextSelection } from '@tiptap/pm/state';
	import Image from '@tiptap/extension-image';
	import Placeholder from '@tiptap/extension-placeholder';
	import TaskItem from '@tiptap/extension-task-item';
	import TaskList from '@tiptap/extension-task-list';
	import StarterKit from '@tiptap/starter-kit';
	import { sanitizeDocHtml, toEditorHtml } from '$lib/doc-html';
	import {
		cleanItemTitle,
		extractItemTimeboxMinutes,
		formatCountdown,
		type LiveTimerState
	} from '$lib/agenda-timeboxes';
	import { renderInline } from '$lib/markdown';
	import InlineAgendaBlock, { type LiveBlockStore } from './InlineAgendaBlock.svelte';
	import SlashMenu from './SlashMenu.svelte';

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
		presentSize = 1.3,
		readOnly = false,
		showToolbar = true,
		compact = false,
		placeholder = '',
		enableItemLive = false,
		liveTimer = null,
		liveRemainingSec = 0,
		canManageLive = false,
		liveBlockStore,
		onLivePost,
		onCreateAskBlock,
		onCreateDecisionBlock,
		onRemoveBlock,
		onChange,
		onSaveNow,
		onActionCreated,
		onStartVote,
		onStartInput,
		onStartTimer,
		onStartItemTimer,
		onPauseTimer,
		onResumeTimer,
		onAddMinute,
		onClearTimer,
		onActiveItemVisibilityChange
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
		presentSize?: number;
		readOnly?: boolean;
		showToolbar?: boolean;
		compact?: boolean;
		placeholder?: string;
		enableItemLive?: boolean;
		liveTimer?: LiveTimerState | null;
		liveRemainingSec?: number;
		canManageLive?: boolean;
		liveBlockStore?: LiveBlockStore;
		onLivePost?: (payload: Record<string, unknown>) => Promise<boolean>;
		onCreateAskBlock?: (prompt: string) => Promise<number | null>;
		onCreateDecisionBlock?: (title: string, rule: string) => Promise<number | null>;
		onRemoveBlock?: (key: string) => void;
		onChange?: (nextHtml: string, immediate?: boolean) => void;
		onSaveNow?: () => void;
		onActionCreated?: () => void;
		onStartVote?: (prompt: string) => void;
		onStartInput?: (prompt: string) => void;
		onStartTimer?: (label: string) => void;
		onStartItemTimer?: (minutes: number, label: string) => void;
		onPauseTimer?: () => void;
		onResumeTimer?: () => void;
		onAddMinute?: () => void;
		onClearTimer?: () => void;
		onActiveItemVisibilityChange?: (visible: boolean) => void;
	} = $props();

	let stageEl: HTMLDivElement | null = $state(null);
	let mountEl: HTMLDivElement | null = $state(null);
	let editor: Editor | null = $state(null);
	// Reactive tick counter bumped on every TipTap transaction so toolbar active states stay live.
	let txTick = $state(0);
	let lastSynced = '';
	let lastSyncedCanon = '';
	let syncedMeetingId = 0;

	type ItemSlot = {
		key: string;
		index: number;
		top: number;
		title: string;
		minutes: number | null;
	};
	let itemSlots = $state<ItemSlot[]>([]);
	let openSlotKey = $state<string | null>(null);
	let slotCustomMin = $state(5);

	// Minimal inline composer for embedding an Ask or Proposed Decision right at the cursor!
	let inlineComposer = $state<'none' | 'ask' | 'decision'>('none');
	let composerTitle = $state('');
	let composerRule = $state('');
	let composerBusy = $state(false);
	let composerErr = $state('');
	let composerInputEl = $state<HTMLInputElement | null>(null);
	let savedInsertPos = $state<number | null>(null);
	let savedSelectionPos = $state<number | null>(null);
	let lastCursorAfterPos = $state<number | null>(null);

	function canonicalHtml(html: string): string {
		const norm = normalizeHtml(html);
		return norm ? sanitizeDocHtml(norm) : '';
	}

	function markSynced(html: string) {
		lastSynced = normalizeHtml(html);
		lastSyncedCanon = canonicalHtml(lastSynced);
	}

	function computeLineAfterPos(ed: Editor): number {
		try {
			const fromPos = ed.state.selection.$from;
			// Prefer immediately after the current textblock (paragraph/heading) so it stays inside the same agenda item!
			if (fromPos.depth >= 1) return fromPos.after(fromPos.depth);
		} catch {
			// fall through
		}
		return ed.state.doc.content.size;
	}

	function captureInsertPos(preserveExisting = false) {
		if (preserveExisting && savedInsertPos !== null) return;
		const ed = editor;
		if (!ed) {
			savedInsertPos = null;
			return;
		}
		savedInsertPos = ed.isFocused ? computeLineAfterPos(ed) : (lastCursorAfterPos ?? computeLineAfterPos(ed));
	}

	export function openInlineComposer(kind: 'ask' | 'decision', prefill = '') {
		// Preserve exact cursor position captured when opening /slash menu; otherwise capture current cursor.
		captureInsertPos(savedInsertPos !== null);
		inlineComposer = kind;
		composerTitle = prefill.trim().slice(0, 200);
		composerRule = '';
		composerErr = '';
		tick().then(() => composerInputEl?.focus({ preventScroll: true }));
	}

	function toggleInlineComposer(kind: 'ask' | 'decision') {
		if (inlineComposer === kind) {
			inlineComposer = 'none';
			savedInsertPos = null;
			return;
		}
		savedInsertPos = null;
		openInlineComposer(kind);
	}

	async function submitInlineComposer(e: SubmitEvent) {
		e.preventDefault();
		if (composerBusy || !composerTitle.trim()) return;
		composerBusy = true;
		composerErr = '';
		try {
			if (inlineComposer === 'ask' && onCreateAskBlock) {
				const createdId = await onCreateAskBlock(composerTitle.trim());
				if (createdId) {
					insertAgendaBlock('ask', createdId);
					inlineComposer = 'none';
					composerTitle = '';
				} else {
					composerErr = 'Could not create question.';
				}
			} else if (inlineComposer === 'decision' && onCreateDecisionBlock) {
				const createdId = await onCreateDecisionBlock(composerTitle.trim(), composerRule.trim());
				if (createdId) {
					insertAgendaBlock('decision', createdId);
					inlineComposer = 'none';
					composerTitle = '';
					composerRule = '';
				} else {
					composerErr = 'Could not create proposed decision.';
				}
			}
		} finally {
			composerBusy = false;
		}
	}

	/** Saves or clears a custom [Xm] timer directly on the given top-level agenda item. */
	function saveItemTimer(slotIndex: number, minutes: number | null) {
		const ed = editor;
		if (!ed || readOnly) return;
		let seen = 0;
		let targetStart = -1;
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		let targetNode: any = null;
		ed.state.doc.forEach((topChild, topOffset) => {
			if (topChild.type.name !== 'taskList') return;
			topChild.forEach((li, liOffset) => {
				if (li.type.name !== 'taskItem') return;
				if (seen === slotIndex) {
					targetStart = topOffset + 1 + liOffset;
					targetNode = li;
				}
				seen++;
			});
		});
		if (!targetNode || targetStart < 0) return;
		const tr = ed.state.tr;
		const timeRe = /\s*(?:\[\d{1,3}\s*(?:m|min|mins|minute|minutes)\]|(?:\(\s*~?\s*\d{1,3}\s*(?:m|min|mins|minute|minutes)\s*\)))/gi;
		const edits: Array<{ from: number; to: number }> = [];
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		targetNode.descendants((child: any, relPos: number) => {
			if (!child.isText || !child.text) return;
			let m: RegExpExecArray | null;
			timeRe.lastIndex = 0;
			while ((m = timeRe.exec(child.text))) {
				const from = targetStart + 1 + relPos + m.index;
				edits.push({ from, to: from + m[0].length });
			}
		});
		for (let i = edits.length - 1; i >= 0; i--) {
			tr.delete(edits[i].from, edits[i].to);
		}
		if (minutes && minutes >= 1 && minutes <= 180) {
			const updatedLi = tr.doc.nodeAt(targetStart);
			const firstP = updatedLi?.firstChild;
			if (firstP && firstP.isTextblock) {
				const insertPos = targetStart + 1 + 1 + firstP.content.size;
				tr.insertText(` [${minutes}m]`, insertPos);
			}
		}
		ed.view.dispatch(tr);
		const next = normalizeHtml(ed.getHTML());
		markSynced(next);
		onChange?.(next, true);
		openSlotKey = null;
		requestAnimationFrame(measureItemSlots);
	}

	const hasLiveTimer = $derived(
		!!(liveTimer && (liveTimer.durationSec > 0 || !!liveTimer.endsAt || liveTimer.remainingSec > 0))
	);
	const timerExpired = $derived(hasLiveTimer && liveRemainingSec === 0 && !!(liveTimer?.expired || liveTimer?.running));
	const timerWarning = $derived(hasLiveTimer && liveRemainingSec > 0 && liveRemainingSec <= 30 && !!liveTimer?.running);
	const timerPct = $derived(
		liveTimer && liveTimer.durationSec > 0
			? Math.min(100, Math.max(0, (liveRemainingSec / liveTimer.durationSec) * 100))
			: 0
	);

	function timerMatchesSlot(slot: ItemSlot): boolean {
		if (!hasLiveTimer || !liveTimer?.label) return false;
		const a = slot.title.toLowerCase();
		const b = liveTimer.label.toLowerCase();
		if (!a || !b) return false;
		return a === b || (b.length >= 12 && a.startsWith(b.slice(0, 24))) || (a.length >= 12 && b.startsWith(a.slice(0, 24)));
	}

	function measureItemSlots() {
		if (!enableItemLive || !mountEl || !stageEl) {
			if (itemSlots.length) itemSlots = [];
			return;
		}
		const stageRect = stageEl.getBoundingClientRect();
		const lis = Array.from(mountEl.querySelectorAll<HTMLLIElement>('.gdoc-prose > ul[data-type="taskList"] > li'));
		const next: ItemSlot[] = [];
		lis.forEach((li, idx) => {
			const firstP = li.querySelector(':scope > div > p');
			const rawFirst = (firstP?.textContent ?? li.textContent ?? '').trim();
			const title = cleanItemTitle(rawFirst) || `Agenda item ${idx + 1}`;
			const minutes = extractItemTimeboxMinutes(li.textContent ?? '');
			const rect = li.getBoundingClientRect();
			const top = Math.max(0, Math.round(rect.top - stageRect.top + 6));
			next.push({ key: `slot-${idx}`, index: idx, top, title, minutes });
		});
		itemSlots = next;
		checkActiveSlotVisibility();
	}

	function checkActiveSlotVisibility() {
		if (!enableItemLive || !mountEl || !hasLiveTimer) {
			onActiveItemVisibilityChange?.(false);
			return;
		}
		const activeIdx = itemSlots.findIndex((s) => timerMatchesSlot(s));
		if (activeIdx < 0) {
			onActiveItemVisibilityChange?.(false);
			return;
		}
		const li = mountEl.querySelectorAll<HTMLLIElement>('.gdoc-prose > ul[data-type="taskList"] > li')[activeIdx];
		if (!li) {
			onActiveItemVisibilityChange?.(false);
			return;
		}
		const rect = li.getBoundingClientRect();
		const visible = rect.top < window.innerHeight - 28 && rect.top + 56 > 56;
		onActiveItemVisibilityChange?.(visible);
	}

	function toggleSlotMenu(slot: ItemSlot, e: MouseEvent) {
		e.stopPropagation();
		if (openSlotKey === slot.key) {
			openSlotKey = null;
		} else {
			openSlotKey = slot.key;
			slotCustomMin = slot.minutes ?? 5;
		}
	}

	function triggerItemTimer(slot: ItemSlot, mins: number) {
		openSlotKey = null;
		onStartItemTimer?.(Math.max(1, Math.min(180, Math.round(mins) || 5)), slot.title);
	}

	// Slash menu & inline image upload state
	let slashOpen = $state(false);
	let slashQuery = $state('');
	let slashLine = $state('');
	let slashMenuRef: SlashMenu | null = $state(null);
	let imageInputEl: HTMLInputElement | null = $state(null);
	let uploadingImage = $state(false);
	let uploadError = $state('');
	let stickyTop = $state(0);

	async function uploadFilesInline(files: File[], dropPos?: number) {
		const ed = editor;
		if (!ed || readOnly || !files.length) return;
		uploadingImage = true;
		uploadError = '';
		try {
			const send = async (withTeam: boolean) => {
				const fd = new FormData();
				if (withTeam && teamId > 0) fd.set('team_id', String(teamId));
				for (const f of files) fd.append('files', f);
				return fetch('/files/upload', { method: 'POST', body: fd });
			};
			let res = await send(true);
			if (res.status === 403 && teamId > 0) {
				// Fall back to default upload place if the user isn't on the meeting's primary team.
				res = await send(false);
			}
			if (!res.ok) {
				uploadError = res.status === 413 ? 'File is too large (max 32 MB).' : 'Could not upload image.';
				return;
			}
			const data = (await res.json()) as { files?: { name: string; href: string; media_type?: string }[] };
			const uploaded = data.files ?? [];
			if (!uploaded.length) return;

			let chain = ed.chain().focus();
			if (typeof dropPos === 'number') {
				chain = chain.setTextSelection(dropPos);
			}
			for (const f of uploaded) {
				const isImg = /^image\//i.test(f.media_type ?? '') || /\.(png|jpe?g|gif|webp|avif)$/i.test(f.name);
				if (isImg) {
					chain = chain.setImage({ src: `${f.href}?inline=1`, alt: f.name });
				} else {
					const safeHref = f.href.replace(/"/g, '&quot;');
					const safeName = f.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
					chain = chain.insertContent(`<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeName}</a>&nbsp;`);
				}
			}
			chain.run();
			const next = normalizeHtml(ed.getHTML());
			markSynced(next);
			onChange?.(next, true);
		} catch {
			uploadError = 'Could not upload image.';
		} finally {
			uploadingImage = false;
			if (imageInputEl) imageInputEl.value = '';
		}
	}

	function normalizeHtml(html: string): string {
		const trimmed = html.trim();
		if (!trimmed || trimmed === '<p></p>' || trimmed === '<p><br></p>') return '';
		return trimmed;
	}

	function currentParagraphText(ed: Editor): string {
		const fromPos = ed.state.selection.$from;
		return fromPos.parent.textContent.trim();
	}

	function openSlashMenu(ed: Editor) {
		savedInsertPos = computeLineAfterPos(ed);
		savedSelectionPos = ed.state.selection.from;
		slashQuery = '';
		slashLine = currentParagraphText(ed);
		slashOpen = true;
	}

	function closeSlash() {
		slashOpen = false;
		slashQuery = '';
		tick().then(() => {
			if (inlineComposer === 'none') {
				savedInsertPos = null;
				savedSelectionPos = null;
				editor?.commands.focus(undefined, { scrollIntoView: false });
			}
		});
	}

	function insertFromSlash(inserted: string) {
		const ed = editor;
		const restorePos = savedSelectionPos;
		slashOpen = false;
		slashQuery = '';
		savedInsertPos = null;
		savedSelectionPos = null;
		if (!ed) return;

		const focusPos =
			restorePos !== null ? Math.max(0, Math.min(restorePos, ed.state.doc.content.size)) : undefined;

		if (inserted === '- ') {
			if (focusPos !== undefined) ed.chain().focus(focusPos, { scrollIntoView: false }).run();
			toggleListSmart(ed, 'bulletList');
			return;
		}
		if (inserted === '- [ ] ') {
			ed.chain().focus(focusPos, { scrollIntoView: false }).toggleTaskList().run();
			return;
		}
		if (inserted === '> ') {
			ed.chain().focus(focusPos, { scrollIntoView: false }).toggleBlockquote().run();
			return;
		}
		if (inserted === '> **Decision:** ') {
			ed.chain().focus(focusPos, { scrollIntoView: false }).setBlockquote().insertContent('<strong>Decision:</strong> ').run();
			return;
		}
		if (inserted === '### ') {
			ed.chain().focus(focusPos, { scrollIntoView: false }).toggleHeading({ level: 3 }).run();
			return;
		}
		if (inserted === '\n---\n') {
			ed.chain().focus(focusPos, { scrollIntoView: false }).setHorizontalRule().run();
			return;
		}

		// Handle inline image insertions from /upload (![alt](url))
		const imgMatches = Array.from(inserted.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g));
		if (imgMatches.length) {
			let chain = ed.chain().focus(focusPos, { scrollIntoView: false });
			for (const m of imgMatches) {
				chain = chain.setImage({ src: m[2], alt: m[1] || 'image' });
			}
			const remainder = inserted.replace(/!\[[^\]]*\]\([^)\s]+\)/g, '').trim();
			if (remainder) {
				chain = chain.insertContent(`${renderInline(remainder)}&nbsp;`);
			}
			chain.run();
			const next = normalizeHtml(ed.getHTML());
			markSynced(next);
			onChange?.(next, true);
			return;
		}

		// Convert inline link/text insertions (from Hub link picker, file upload, timestamp, or AI) to rich HTML.
		const html = renderInline(inserted.trimEnd());
		ed.chain().focus(focusPos, { scrollIntoView: false }).insertContent(`${html}&nbsp;`).run();
		const next = normalizeHtml(ed.getHTML());
		markSynced(next);
		onChange?.(next, true);
	}

	function promptForLink() {
		const ed = editor;
		if (!ed || readOnly) return;
		const prev = (ed.getAttributes('link').href as string | undefined) ?? '';
		const entered = window.prompt('Link URL (leave empty to remove link):', prev || 'https://');
		if (entered === null) return;
		const url = entered.trim();
		if (!url) {
			ed.chain().focus().extendMarkRange('link').unsetLink().run();
			return;
		}
		const href = /^(?:https?:\/\/|mailto:|\/)/i.test(url) ? url : `https://${url}`;
		if (ed.state.selection.empty) {
			ed.chain()
				.focus()
				.insertContent(`<a href="${href.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${href}</a>&nbsp;`)
				.run();
		} else {
			ed.chain().focus().extendMarkRange('link').setLink({ href }).run();
		}
	}

	function runToolbar(fn: (ed: Editor) => void) {
		if (!editor || readOnly) return;
		fn(editor);
		txTick++;
	}

	/**
	 * Toggle a bullet or numbered list smartly:
	 * When inside a checkable agenda item (`taskItem`), NEVER convert the entire agenda's `taskList`!
	 * Instead, convert only the selected lines (splitting on `<br>` / paragraphs) into a nested list inside that item.
	 */
	function toggleListSmart(ed: Editor, listKind: 'bulletList' | 'orderedList') {
		const tag = listKind === 'orderedList' ? 'ol' : 'ul';
		if (ed.isActive('taskItem') && !ed.isActive(listKind)) {
			const { from, to, empty } = ed.state.selection;
			if (!empty) {
				const slice = ed.state.doc.slice(from, to);
				const holder = document.createElement('div');
				const frag = DOMSerializer.fromSchema(ed.schema).serializeFragment(slice.content);
				holder.appendChild(frag);
				const rawLines = holder.innerHTML
					.replace(/<\/p>\s*<p[^>]*>/gi, '<br>')
					.replace(/^<p[^>]*>/i, '')
					.replace(/<\/p>$/i, '')
					.split(/<br\s*\/?>/i)
					.map((line) => line.trim())
					.filter(Boolean);
				if (rawLines.length) {
					const itemsHtml = rawLines.map((line) => `<li><p>${line}</p></li>`).join('');
					ed.chain().focus().deleteRange({ from, to }).insertContent(`<${tag}>${itemsHtml}</${tag}>`).run();
					return;
				}
			} else if (!ed.isActive('bulletList') && !ed.isActive('orderedList')) {
				ed.chain().focus().insertContent(`<${tag}><li><p></p></li></${tag}>`).run();
				return;
			}
		}
		if (listKind === 'orderedList') ed.chain().focus().toggleOrderedList().run();
		else ed.chain().focus().toggleBulletList().run();
	}

	export function addNote() {
		const ed = editor;
		if (!ed || readOnly) return;
		if (ed.isEmpty) {
			ed.chain().focus().setBlockquote().run();
			return;
		}
		const last = ed.state.doc.lastChild;
		if (last?.type.name === 'blockquote' && last.textContent.trim() === '') {
			ed.chain().focus('end').run();
			return;
		}
		const endPos = ed.state.doc.content.size;
		ed.chain().focus().insertContentAt(endPos, '<blockquote><p></p></blockquote>').focus('end').run();
	}

	/** Appends rich HTML (e.g. a revealed live round summary) at the end of the document and saves immediately. */
	export function appendHtml(html: string) {
		const ed = editor;
		if (!ed || readOnly || !html.trim()) return;
		const endPos = ed.state.doc.content.size;
		ed.chain().insertContentAt(endPos, html).run();
		const next = normalizeHtml(ed.getHTML());
		markSynced(next);
		onChange?.(next, true);
	}

	/** True while the user's cursor is inside this editor, SlashMenu, composer, or an embedded Ask/Decision input (so live polling never clobbers typing or selection). */
	export function isFocused(): boolean {
		return (
			!!editor?.isFocused ||
			slashOpen ||
			inlineComposer !== 'none' ||
			(typeof document !== 'undefined' && !!mountEl?.contains(document.activeElement))
		);
	}

	/** Inserts an embedded interactive Ask or Proposed Decision card right beneath the cursor (never jumping to the bottom of the agenda). */
	export function insertAgendaBlock(kind: 'ask' | 'decision', blockId: number) {
		const ed = editor;
		if (!ed || readOnly || blockId < 1) return;
		const blockType = ed.schema.nodes.agendaBlock;
		if (!blockType) return;
		const node = blockType.create({ kind, blockId });
		const doc = ed.state.doc;
		const targetPos = Math.max(0, Math.min(savedInsertPos ?? lastCursorAfterPos ?? computeLineAfterPos(ed), doc.content.size));

		// Find the closest enclosing ancestor at targetPos that accepts an agendaBlock (usually the exact taskItem / listItem / doc).
		let insertPos: number | null = null;
		try {
			const resolved = doc.resolve(targetPos);
			for (let d = resolved.depth; d >= 0; d--) {
				const parent = resolved.node(d);
				const index = d === resolved.depth ? resolved.index(d) : resolved.indexAfter(d);
				if (parent.canReplaceWith(index, index, blockType)) {
					insertPos = d === resolved.depth ? targetPos : resolved.after(d + 1);
					break;
				}
			}
		} catch {
			insertPos = null;
		}

		if (insertPos !== null) {
			const tr = ed.state.tr.insert(insertPos, node);
			ed.view.dispatch(tr);
			lastCursorAfterPos = Math.min(insertPos + node.nodeSize, ed.state.doc.content.size);
		} else {
			ed.chain().insertContentAt(targetPos, { type: 'agendaBlock', attrs: { kind, blockId } }).run();
			lastCursorAfterPos = Math.min(targetPos + node.nodeSize, ed.state.doc.content.size);
		}

		savedInsertPos = null;
		savedSelectionPos = null;
		const next = normalizeHtml(ed.getHTML());
		markSynced(next);
		onChange?.(next, true);
		requestAnimationFrame(() => {
			const el = mountEl?.querySelector<HTMLElement>(`[data-hub-block="${kind}"][data-id="${blockId}"]`);
			if (!el) return;
			const rect = el.getBoundingClientRect();
			if (rect.top < 72 || rect.bottom > window.innerHeight - 24) {
				el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
			}
		});
	}

	function appendAgendaItem() {
		const ed = editor;
		if (!ed || readOnly) return;
		if (mode === 'during') {
			addNote();
			return;
		}
		ed.chain().focus('end').insertContent('<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p></p></li></ul>').run();
	}

	function indentList(ed: Editor) {
		if (ed.can().sinkListItem('taskItem')) {
			ed.chain().focus().sinkListItem('taskItem').run();
		} else if (ed.can().sinkListItem('listItem')) {
			ed.chain().focus().sinkListItem('listItem').run();
		}
	}

	function outdentList(ed: Editor) {
		if (ed.can().liftListItem('taskItem')) {
			ed.chain().focus().liftListItem('taskItem').run();
		} else if (ed.can().liftListItem('listItem')) {
			ed.chain().focus().liftListItem('listItem').run();
		}
	}

	onMount(() => {
		if (!mountEl) return;
		const initialHtml = toEditorHtml(value);
		markSynced(initialHtml);
		syncedMeetingId = meetingId;

		const AgendaBlockNode = Node.create({
			name: 'agendaBlock',
			group: 'block',
			atom: true,
			selectable: true,
			addAttributes() {
				return {
					kind: { default: 'ask' },
					blockId: { default: 0 }
				};
			},
			parseHTML() {
				return [
					{
						tag: 'div[data-hub-block]',
						getAttrs: (el) => {
							if (!(el instanceof HTMLElement)) return false;
							const k = el.getAttribute('data-hub-block');
							const bid = Number(el.getAttribute('data-id') || 0);
							if ((k !== 'ask' && k !== 'decision') || !Number.isInteger(bid) || bid < 1) return false;
							return { kind: k, blockId: bid };
						}
					}
				];
			},
			renderHTML({ node }) {
				return ['div', { 'data-hub-block': String(node.attrs.kind || 'ask'), 'data-id': String(node.attrs.blockId || 0) }];
			},
			addNodeView() {
				return ({ node, getPos, editor: viewEd }) => {
					const dom = document.createElement('div');
					const blockKind = node.attrs.kind === 'decision' ? 'decision' : 'ask';
					const blockIdNum = Number(node.attrs.blockId || 0);
					dom.className = 'agenda-block-host';
					dom.dataset.hubBlock = blockKind;
					dom.dataset.id = String(blockIdNum);
					let mounted: Record<string, unknown> | null = null;
					if (liveBlockStore && onLivePost) {
						mounted = mount(InlineAgendaBlock, {
							target: dom,
							props: {
								kind: blockKind,
								blockId: blockIdNum,
								store: liveBlockStore,
								onPost: onLivePost,
								onRemove: readOnly
									? undefined
									: () => {
											onRemoveBlock?.(`${blockKind}:${blockIdNum}`);
											const pos = typeof getPos === 'function' ? getPos() : null;
											if (typeof pos === 'number') {
												viewEd.chain().focus(undefined, { scrollIntoView: false }).deleteRange({ from: pos, to: pos + node.nodeSize }).run();
											}
										}
							}
						});
					}
					return {
						dom,
						stopEvent: () => true,
						ignoreMutation: () => true,
						destroy() {
							if (mounted) unmount(mounted);
						}
					};
				};
			}
		});

		const ed = new Editor({
			element: mountEl,
			editable: !readOnly,
			content: initialHtml,
			extensions: [
				StarterKit.configure({
					heading: { levels: [1, 2, 3] },
					link: {
						openOnClick: true,
						autolink: true,
						linkOnPaste: true,
						defaultProtocol: 'https',
						HTMLAttributes: {
							target: '_blank',
							rel: 'noopener noreferrer'
						}
					}
				}),
				TaskList,
				TaskItem.configure({ nested: true }),
				Image.configure({
					inline: false,
					allowBase64: false
				}),
				AgendaBlockNode,
				Placeholder.configure({
					placeholder: placeholder || (mode === 'during' ? 'Take notes… (type / to link Hub pages, people, or tasks)' : 'Start typing… (type / to insert Hub links, tasks, or headings)')
				})
			],
			editorProps: {
				attributes: {
					class: 'gdoc-prose',
					spellcheck: 'true'
				},
				handlePaste(_view, event) {
					if (readOnly) return false;
					const items = Array.from(event.clipboardData?.items ?? []);
					const imgFiles = items
						.filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
						.map((it) => it.getAsFile())
						.filter((f): f is File => f !== null);
					if (imgFiles.length) {
						event.preventDefault();
						uploadFilesInline(imgFiles);
						return true;
					}
					return false;
				},
				handleDrop(view, event, _slice, moved) {
					if (readOnly || moved) return false;
					const dropped = Array.from(event.dataTransfer?.files ?? []).filter((f) => f.size > 0);
					if (!dropped.length) return false;
					event.preventDefault();
					const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
					uploadFilesInline(dropped, coords?.pos);
					return true;
				},
				handleTripleClick(view, pos, event) {
					const resolved = view.state.doc.resolve(pos);
					const parent = resolved.parent;
					if (!parent.isTextblock) return false;
					let hasBreak = false;
					let lineStart = 0;
					let lineEnd = parent.content.size;
					const relPos = resolved.parentOffset;
					parent.forEach((child, offset) => {
						if (child.type.name !== 'hardBreak') return;
						hasBreak = true;
						const brEnd = offset + child.nodeSize;
						if (brEnd <= relPos) {
							lineStart = brEnd;
						} else if (offset >= relPos && lineEnd === parent.content.size) {
							lineEnd = offset;
						}
					});
					if (!hasBreak) return false;
					event.preventDefault();
					const blockStart = resolved.start();
					const sel = TextSelection.create(view.state.doc, blockStart + lineStart, blockStart + lineEnd);
					view.dispatch(view.state.tr.setSelection(sel));
					return true;
				},
				handleKeyDown(view, event) {
					if (slashOpen && slashMenuRef?.handleKey(event)) return true;

					if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
						event.preventDefault();
						const next = normalizeHtml(ed.getHTML());
						markSynced(next);
						onChange?.(next, true);
						onSaveNow?.();
						return true;
					}

					if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
						event.preventDefault();
						promptForLink();
						return true;
					}

					if (event.key === 'Tab') {
						if (ed.isActive('bulletList') || ed.isActive('orderedList') || ed.isActive('taskList')) {
							event.preventDefault();
							if (event.shiftKey) outdentList(ed);
							else indentList(ed);
							return true;
						}
					}

					// Open the meeting SlashMenu on a bare `/` at the start of a line or right after whitespace.
					if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
						const { state } = view;
						const sel = state.selection;
						if (sel.empty) {
							const textBefore = sel.$from.parent.textBetween(0, sel.$from.parentOffset, '\0', '\0');
							if (textBefore === '' || /[\s\u00a0]$/.test(textBefore)) {
								event.preventDefault();
								openSlashMenu(ed);
								return true;
							}
						}
					}

					return false;
				}
			},
			onTransaction({ editor: trEd }) {
				txTick++;
				if (trEd.isFocused) {
					lastCursorAfterPos = computeLineAfterPos(trEd);
				}
			},
			onUpdate({ editor: updated }) {
				const next = normalizeHtml(updated.getHTML());
				if (next !== lastSynced) {
					markSynced(next);
					onChange?.(next, false);
				}
			}
		});

		editor = ed;

		const updateStickyTop = () => {
			if (window.innerWidth <= 900) {
				const sidebar = document.querySelector<HTMLElement>('.sidebar');
				stickyTop = sidebar ? Math.round(sidebar.getBoundingClientRect().height) : 0;
			} else {
				stickyTop = 0;
			}
		};
		const onResize = () => {
			updateStickyTop();
			measureItemSlots();
		};
		const onScroll = () => checkActiveSlotVisibility();
		const onDocClick = () => {
			if (openSlotKey) openSlotKey = null;
		};
		updateStickyTop();
		requestAnimationFrame(measureItemSlots);
		window.addEventListener('resize', onResize, { passive: true });
		window.addEventListener('scroll', onScroll, { passive: true, capture: true });
		window.addEventListener('click', onDocClick);
		let ro: ResizeObserver | null = null;
		const sidebar = document.querySelector<HTMLElement>('.sidebar');
		if (typeof ResizeObserver !== 'undefined') {
			ro = new ResizeObserver(() => {
				updateStickyTop();
				measureItemSlots();
			});
			if (sidebar) ro.observe(sidebar);
			if (mountEl) ro.observe(mountEl);
		}
		return () => {
			window.removeEventListener('resize', onResize);
			window.removeEventListener('scroll', onScroll, { capture: true });
			window.removeEventListener('click', onDocClick);
			ro?.disconnect();
		};
	});

	// Re-measure right-side agenda item slots whenever text, font size, or presentation mode changes.
	$effect(() => {
		void txTick;
		void inPresent;
		void presentSize;
		void enableItemLive;
		void liveTimer?.label;
		void hasLiveTimer;
		if (typeof requestAnimationFrame !== 'undefined') {
			const raf = requestAnimationFrame(measureItemSlots);
			return () => cancelAnimationFrame(raf);
		}
	});

	onDestroy(() => {
		editor?.destroy();
		editor = null;
	});

	// Keep editable state synced if readOnly toggles.
	$effect(() => {
		if (editor && editor.isEditable !== !readOnly) {
			editor.setEditable(!readOnly);
		}
	});

	// Sync external value changes (initial load, switching meetings, or remote edits) without interrupting typing or jumping scroll!
	$effect(() => {
		const ed = editor;
		if (!ed) return;
		const incoming = toEditorHtml(value);
		const canonIncoming = canonicalHtml(incoming);
		const insideBlockInput = typeof document !== 'undefined' && !!mountEl?.contains(document.activeElement);
		if (ed.isFocused || slashOpen || inlineComposer !== 'none' || insideBlockInput) return;
		if (canonIncoming === lastSyncedCanon) return;
		if (canonIncoming === canonicalHtml(ed.getHTML())) {
			markSynced(incoming);
			return;
		}
		const sameMeeting = syncedMeetingId === meetingId;
		const prevScrollY = sameMeeting && typeof window !== 'undefined' ? window.scrollY : null;
		syncedMeetingId = meetingId;
		markSynced(incoming);
		ed.commands.setContent(incoming || '', { emitUpdate: false });
		if (prevScrollY !== null && typeof window !== 'undefined') {
			window.scrollTo({ top: prevScrollY, behavior: 'instant' as ScrollBehavior });
			requestAnimationFrame(() => {
				if (Math.abs(window.scrollY - prevScrollY) > 4) {
					window.scrollTo({ top: prevScrollY, behavior: 'instant' as ScrollBehavior });
				}
			});
		}
	});

	const isActive = (name: string, attrs?: Record<string, unknown>) => {
		void txTick;
		return editor ? editor.isActive(name, attrs) : false;
	};
	const canRun = (fn: (ed: Editor) => boolean) => {
		void txTick;
		return editor ? fn(editor) : false;
	};
</script>

<div
	class="gdoc-wrap"
	class:gdoc-present={inPresent}
	class:gdoc-readonly={readOnly}
	class:gdoc-compact={compact}
	class:gdoc-has-item-live={enableItemLive && itemSlots.length > 0}
	class:gdoc-timer-running={enableItemLive && hasLiveTimer}
>
	{#if !readOnly && showToolbar}
		<div class="gdoc-toolbar-dock" style="--gdoc-sticky-top: {stickyTop}px;">
			<div class="gdoc-toolbar" role="toolbar" aria-label="Formatting">
			<div class="tb-group">
				<button
					type="button"
					class="tb-btn"
					class:active={isActive('taskList') && !isActive('bulletList') && !isActive('orderedList')}
					title="Agenda item"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => runToolbar((ed) => ed.chain().focus().toggleTaskList().run())}
				>○</button>
				<button
					type="button"
					class="tb-btn"
					class:active={isActive('bulletList')}
					title="Bullet list (converts selected lines inside an agenda item)"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => runToolbar((ed) => toggleListSmart(ed, 'bulletList'))}
				>•≡</button>
				<button
					type="button"
					class="tb-btn tb-text"
					class:active={isActive('orderedList')}
					title="Numbered list"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => runToolbar((ed) => toggleListSmart(ed, 'orderedList'))}
				>1.</button>
				<button
					type="button"
					class="tb-btn"
					title="Outdent (⇧Tab)"
					disabled={!canRun((ed) => ed.can().liftListItem('taskItem') || ed.can().liftListItem('listItem'))}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => runToolbar(outdentList)}
				>⇤</button>
				<button
					type="button"
					class="tb-btn"
					title="Indent (Tab)"
					disabled={!canRun((ed) => ed.can().sinkListItem('taskItem') || ed.can().sinkListItem('listItem'))}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => runToolbar(indentList)}
				>⇥</button>
			</div>

			<span class="tb-sep" aria-hidden="true"></span>

			<div class="tb-group">
				<button
					type="button"
					class="tb-btn tb-bold"
					class:active={isActive('bold')}
					title="Bold (⌘B)"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => runToolbar((ed) => ed.chain().focus().toggleBold().run())}
				>B</button>
				<button
					type="button"
					class="tb-btn tb-italic"
					class:active={isActive('italic')}
					title="Italic (⌘I)"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => runToolbar((ed) => ed.chain().focus().toggleItalic().run())}
				>I</button>
				<button
					type="button"
					class="tb-btn tb-text"
					class:active={isActive('heading', { level: 3 })}
					title="Section heading"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => runToolbar((ed) => ed.chain().focus().toggleHeading({ level: 3 }).run())}
				>H</button>
			</div>

			<span class="tb-sep" aria-hidden="true"></span>

			<div class="tb-group">
				<button
					type="button"
					class="tb-btn tb-text"
					class:active={isActive('blockquote')}
					title="Blue meeting note"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => runToolbar((ed) => ed.chain().focus().toggleBlockquote().run())}
				>Note</button>
				<button
					type="button"
					class="tb-btn tb-text"
					class:active={isActive('link')}
					title="Link (⌘K)"
					onmousedown={(e) => e.preventDefault()}
					onclick={promptForLink}
				>Link</button>
				<button
					type="button"
					class="tb-btn tb-text"
					title="Insert image (or paste / drag & drop images)"
					disabled={uploadingImage}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => imageInputEl?.click()}
				>{uploadingImage ? 'Uploading…' : 'Image'}</button>
				<button
					type="button"
					class="tb-btn tb-text tb-slash"
					title="Insert Hub page, doc, person, task, or file (/)"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => editor && openSlashMenu(editor)}
				>/ Insert</button>
				{#if enableItemLive && canManageLive && onCreateAskBlock && onCreateDecisionBlock}
					<span class="tb-sep" aria-hidden="true"></span>
					<button
						type="button"
						class="tb-btn tb-text"
						class:active={inlineComposer === 'ask'}
						title="Embed a question right under your cursor (prepare beforehand or live)"
						onmousedown={(e) => e.preventDefault()}
						onclick={() => toggleInlineComposer('ask')}
					>+ Ask</button>
					<button
						type="button"
						class="tb-btn tb-text"
						class:active={inlineComposer === 'decision'}
						title="Embed a Proposed Decision (Not confirmed) right under your cursor"
						onmousedown={(e) => e.preventDefault()}
						onclick={() => toggleInlineComposer('decision')}
					>+ Decision</button>
				{/if}
			</div>
			</div>
			{#if inlineComposer !== 'none' && !readOnly}
				<form class="inline-composer" onsubmit={submitInlineComposer}>
					<input
						bind:this={composerInputEl}
						type="text"
						maxlength="200"
						required
						placeholder={inlineComposer === 'ask'
							? 'Question to embed at cursor (answers stay hidden until you click Reveal)…'
							: 'Proposed decision title (embeds as Not confirmed — vote & confirm inside agenda)…'}
						bind:value={composerTitle}
					/>
					{#if inlineComposer === 'decision'}
						<input
							type="text"
							maxlength="400"
							placeholder="Optional exact rule wording…"
							bind:value={composerRule}
						/>
					{/if}
					<button type="submit" class="btn small primary" disabled={composerBusy || !composerTitle.trim()}>
						{composerBusy ? 'Adding…' : inlineComposer === 'ask' ? 'Embed question' : 'Embed decision'}
					</button>
					<button type="button" class="btn small ghost" onclick={() => { inlineComposer = 'none'; savedInsertPos = null; }}>Cancel</button>
					{#if composerErr}<span class="gdoc-upload-err">{composerErr}</span>{/if}
				</form>
			{/if}
		</div>
		<input
			bind:this={imageInputEl}
			type="file"
			accept="image/*"
			multiple
			hidden
			onchange={(e) => {
				const files = Array.from((e.currentTarget as HTMLInputElement).files ?? []);
				if (files.length) uploadFilesInline(files);
			}}
		/>
		{#if uploadError}
			<p class="gdoc-upload-err">{uploadError}</p>
		{/if}
	{/if}

	{#if inlineComposer !== 'none' && !readOnly && !showToolbar}
		<div class="inline-composer-sticky">
			<form class="inline-composer" onsubmit={submitInlineComposer}>
				<input
					bind:this={composerInputEl}
					type="text"
					maxlength="200"
					required
					placeholder={inlineComposer === 'ask'
						? 'Question to embed at cursor (answers stay hidden until you click Reveal)…'
						: 'Proposed decision title (embeds as Not confirmed — vote & confirm inside agenda)…'}
					bind:value={composerTitle}
				/>
				{#if inlineComposer === 'decision'}
					<input
						type="text"
						maxlength="400"
						placeholder="Optional exact rule wording…"
						bind:value={composerRule}
					/>
				{/if}
				<button type="submit" class="btn small primary" disabled={composerBusy || !composerTitle.trim()}>
					{composerBusy ? 'Adding…' : inlineComposer === 'ask' ? 'Embed question' : 'Embed decision'}
				</button>
				<button type="button" class="btn small ghost" onclick={() => { inlineComposer = 'none'; savedInsertPos = null; }}>Cancel</button>
				{#if composerErr}<span class="gdoc-upload-err">{composerErr}</span>{/if}
			</form>
		</div>
	{/if}

	<div class="gdoc-stage" bind:this={stageEl}>
		<div class="gdoc-surface" bind:this={mountEl}></div>
		{#if enableItemLive && itemSlots.length > 0}
			<div class="item-live-layer" aria-label="Agenda item timers">
				{#each itemSlots as slot (slot.key)}
					{@const isActive = timerMatchesSlot(slot)}
					{@const isOpen = openSlotKey === slot.key}
					{#if isActive || slot.minutes !== null || canManageLive}
						<div
							class="item-live-anchor"
							class:is-active={isActive}
							class:is-open={isOpen}
							class:is-empty={!isActive && slot.minutes === null}
							style="top: {slot.top}px;"
							onmousedown={(e) => e.stopPropagation()}
						>
							{#if isActive && liveTimer}
								<div
									class="item-timer-live"
									class:is-warn={timerWarning}
									class:is-expired={timerExpired}
								>
									<span class="item-clock">{formatCountdown(liveRemainingSec)}</span>
									{#if timerExpired}
										<span class="item-up-tag">UP</span>
									{/if}
									{#if canManageLive}
										{#if liveTimer.running}
											<button type="button" class="item-ctl" title="Pause timer" onclick={(e) => { e.stopPropagation(); onPauseTimer?.(); }}>⏸</button>
										{:else if liveRemainingSec > 0}
											<button type="button" class="item-ctl" title="Resume timer" onclick={(e) => { e.stopPropagation(); onResumeTimer?.(); }}>▶</button>
										{/if}
										<button type="button" class="item-ctl" title="Add 1 minute" onclick={(e) => { e.stopPropagation(); onAddMinute?.(); }}>+1m</button>
										<button type="button" class="item-ctl" title="Stop timer" aria-label="Stop timer" onclick={(e) => { e.stopPropagation(); onClearTimer?.(); }}>×</button>
									{/if}
									{#if liveTimer.durationSec > 0}
										<span class="item-timer-bar" aria-hidden="true"><span style="width: {timerPct}%;"></span></span>
									{/if}
								</div>
							{:else if slot.minutes !== null}
								{#if canManageLive}
									<div class="item-pill-group">
										<button
											type="button"
											class="item-start-pill"
											title="Start {slot.minutes}m timer"
											onclick={(e) => { e.stopPropagation(); triggerItemTimer(slot, slot.minutes!); }}
										>
											<span class="item-play" aria-hidden="true">▶</span>
											<span>{slot.minutes}m</span>
										</button>
										<button
											type="button"
											class="item-more-btn"
											title="Edit or remove timer"
											aria-expanded={isOpen}
											onclick={(e) => toggleSlotMenu(slot, e)}
										>✎</button>
									</div>
								{:else}
									<span class="item-time-tag">{slot.minutes}m</span>
								{/if}
							{:else if canManageLive}
								<button
									type="button"
									class="item-add-pill"
									title="Set optional timer for this item"
									aria-expanded={isOpen}
									onclick={(e) => toggleSlotMenu(slot, e)}
								>
									<span aria-hidden="true">+</span>
									<span class="item-add-label">Timer</span>
								</button>
							{/if}

							{#if isOpen && canManageLive}
								<!-- svelte-ignore a11y_click_events_have_key_events -->
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<form
									class="item-popover item-pop-slim"
									onclick={(e) => e.stopPropagation()}
									onsubmit={(e) => {
										e.preventDefault();
										const m = Math.max(1, Math.min(180, Math.round(Number(slotCustomMin)) || 5));
										saveItemTimer(slot.index, m);
									}}
								>
									<input type="number" min="1" max="180" bind:value={slotCustomMin} aria-label="Minutes" />
									<span class="item-pop-unit">min</span>
									<button type="submit" class="btn small">Save</button>
									<button
										type="button"
										class="btn small primary"
										onclick={() => {
											const m = Math.max(1, Math.min(180, Math.round(Number(slotCustomMin)) || 5));
											saveItemTimer(slot.index, m);
											triggerItemTimer(slot, m);
										}}
									>Start</button>
									{#if slot.minutes !== null}
										<button
											type="button"
											class="btn small ghost"
											title="Remove timer from item"
											onclick={() => saveItemTimer(slot.index, null)}
										>×</button>
									{/if}
								</form>
							{/if}
						</div>
					{/if}
				{/each}
			</div>
		{/if}
	</div>

	{#if !readOnly && showToolbar && !inPresent}
		<button type="button" class="gdoc-append-btn" onclick={appendAgendaItem}>
			{mode === 'during' ? '+ Add a note' : '+ Add agenda item'}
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
	{onStartVote}
	{onStartInput}
	{onStartTimer}
/>

<style>
	.gdoc-wrap {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.gdoc-compact {
		gap: 4px;
	}
	.gdoc-toolbar-dock {
		position: sticky;
		top: var(--gdoc-sticky-top, 0px);
		z-index: 15;
		margin: -8px -4px 0;
		padding: 8px 4px 6px;
		background: color-mix(in srgb, var(--surface) 92%, transparent);
		-webkit-backdrop-filter: blur(12px);
		backdrop-filter: blur(12px);
	}
	.gdoc-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 3px;
		padding: 4px 6px;
		border-radius: 9px;
		background: color-mix(in srgb, var(--raised) 82%, var(--surface));
		border: 1px solid color-mix(in srgb, var(--line-strong) 80%, transparent);
		box-shadow: 0 8px 20px -12px rgb(0 0 0 / 0.65);
	}
	.tb-group {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	.tb-sep {
		width: 1px;
		height: 18px;
		margin: 0 4px;
		background: var(--line);
	}
	.tb-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 28px;
		height: 28px;
		padding: 0 7px;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		color: var(--fg);
		font: 500 0.85rem/1 var(--sans);
		cursor: pointer;
		transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
	}
	.tb-btn:hover:not(:disabled) {
		background: color-mix(in srgb, var(--fg) 10%, transparent);
	}
	.tb-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.tb-btn.active {
		background: color-mix(in srgb, var(--blue, #60a5fa) 22%, var(--surface));
		border-color: color-mix(in srgb, var(--blue, #60a5fa) 45%, var(--line));
		color: var(--blue, #60a5fa);
	}
	.tb-text {
		font-size: 0.78rem;
		font-weight: 600;
	}
	.tb-bold {
		font-weight: 800;
	}
	.tb-italic {
		font-style: italic;
		font-family: Georgia, serif;
	}
	.tb-under {
		text-decoration: underline;
	}
	.tb-strike {
		text-decoration: line-through;
	}
	.tb-mono {
		font-family: var(--mono);
		font-size: 0.74rem;
	}
	.tb-slash {
		color: var(--muted);
	}
	.tb-slash:hover:not(:disabled) {
		color: var(--fg);
	}

	.inline-composer-sticky {
		position: fixed;
		top: 66px;
		left: 50%;
		transform: translateX(-50%);
		width: min(760px, calc(100vw - 32px));
		z-index: 10040;
	}
	.inline-composer {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin-top: 6px;
		padding: 8px 10px;
		border-radius: 9px;
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 45%, var(--line-strong));
		background: color-mix(in srgb, var(--surface) 96%, var(--bg));
		box-shadow: 0 10px 28px -10px rgb(0 0 0 / 0.75);
	}
	.inline-composer input {
		flex: 1 1 200px;
		min-width: 0;
		height: 30px;
		padding: 0 9px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: var(--bg);
		color: var(--fg);
		font: 400 0.86rem/1.2 var(--sans);
	}
	.item-pop-slim {
		width: auto !important;
		flex-direction: row !important;
		align-items: center;
		padding: 6px 8px !important;
		gap: 5px !important;
	}
	.item-pop-slim input {
		width: 56px;
		height: 28px;
		padding: 0 6px;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: var(--bg);
		color: var(--fg);
		font: 600 0.82rem/1 var(--mono);
	}
	.gdoc-stage {
		position: relative;
	}
	.gdoc-surface {
		min-height: 120px;
		padding: 4px 2px;
		cursor: text;
	}
	.gdoc-has-item-live .gdoc-surface :global(.gdoc-prose > ul[data-type='taskList'] > li > div > p:first-child) {
		padding-right: 104px;
	}
	.gdoc-has-item-live.gdoc-timer-running .gdoc-surface :global(.gdoc-prose > ul[data-type='taskList'] > li > div > p:first-child) {
		padding-right: 176px;
	}
	.item-live-layer {
		position: absolute;
		inset: 0;
		pointer-events: none;
		z-index: 6;
	}
	.item-live-anchor {
		position: absolute;
		right: 2px;
		display: inline-flex;
		align-items: center;
		pointer-events: auto;
		font-size: 0.8rem;
		line-height: 1.2;
	}
	.item-live-anchor.is-open {
		z-index: 25;
	}
	.item-live-anchor.is-empty {
		opacity: 0.32;
		transition: opacity 0.14s ease;
	}
	.item-live-anchor.is-empty:hover,
	.item-live-anchor.is-empty:focus-within,
	.item-live-anchor.is-open {
		opacity: 1;
	}
	.item-pill-group {
		display: inline-flex;
		align-items: center;
		gap: 3px;
	}
	.item-start-pill,
	.item-add-pill,
	.item-more-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 26px;
		padding: 0 8px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 86%, var(--bg));
		color: var(--muted);
		font: 600 0.75rem/1 var(--mono);
		cursor: pointer;
		transition: border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
	}
	.item-add-pill {
		font-family: var(--sans);
		font-weight: 500;
		background: transparent;
		border-style: dashed;
	}
	.item-more-btn {
		padding: 0 6px;
		font-family: var(--sans);
		background: transparent;
		border-color: transparent;
		opacity: 0.6;
	}
	.item-live-anchor:hover .item-more-btn,
	.item-more-btn:focus-visible,
	.item-live-anchor.is-open .item-more-btn {
		opacity: 1;
		border-color: var(--line);
		background: var(--surface-2);
	}
	.item-start-pill:hover,
	.item-add-pill:hover,
	.item-more-btn:hover {
		border-color: var(--line-strong);
		color: var(--fg);
		background: var(--raised);
	}
	.item-play {
		font-size: 0.62rem;
		opacity: 0.85;
	}
	.item-time-tag {
		display: inline-flex;
		align-items: center;
		height: 24px;
		padding: 0 8px;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
		color: var(--muted);
		font: 600 0.72rem/1 var(--mono);
	}
	.item-timer-live {
		position: relative;
		overflow: hidden;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 28px;
		padding: 0 7px 2px 10px;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 55%, var(--line));
		background: color-mix(in srgb, var(--blue, #60a5fa) 14%, var(--surface));
		color: var(--fg);
		box-shadow: 0 4px 14px -6px rgb(0 0 0 / 0.6);
	}
	.item-timer-live.is-warn {
		border-color: color-mix(in srgb, #f59e0b 65%, var(--line));
		background: color-mix(in srgb, #f59e0b 16%, var(--surface));
	}
	.item-timer-live.is-expired {
		border-color: color-mix(in srgb, var(--accent) 75%, var(--line));
		background: color-mix(in srgb, var(--accent) 22%, var(--surface));
	}
	.item-clock {
		font: 750 0.82rem/1 var(--mono);
		font-variant-numeric: tabular-nums;
	}
	.item-timer-live.is-warn .item-clock {
		color: #fbbf24;
	}
	.item-timer-live.is-expired .item-clock {
		color: #fda4af;
	}
	.item-up-tag {
		font: 800 0.64rem/1 var(--sans);
		letter-spacing: 0.04em;
		color: #fda4af;
	}
	.item-ctl {
		border: 0;
		background: color-mix(in srgb, var(--fg) 10%, transparent);
		color: var(--fg);
		font: 600 0.7rem/1 var(--sans);
		height: 20px;
		padding: 0 5px;
		border-radius: 999px;
		cursor: pointer;
	}
	.item-ctl:hover {
		background: color-mix(in srgb, var(--fg) 20%, transparent);
	}
	.item-timer-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 2.5px;
		background: color-mix(in srgb, var(--fg) 10%, transparent);
	}
	.item-timer-bar > span {
		display: block;
		height: 100%;
		background: var(--blue, #60a5fa);
		transition: width 0.45s linear;
	}
	.item-timer-live.is-warn .item-timer-bar > span {
		background: #f59e0b;
	}
	.item-timer-live.is-expired .item-timer-bar > span {
		background: var(--accent);
	}
	.item-popover {
		position: absolute;
		top: calc(100% + 6px);
		right: 0;
		width: min(290px, calc(100vw - 32px));
		padding: 10px 12px;
		border-radius: 12px;
		border: 1px solid var(--line-strong);
		background: var(--surface);
		box-shadow: 0 16px 38px -10px rgb(0 0 0 / 0.75);
		display: flex;
		flex-direction: column;
		gap: 8px;
		text-align: left;
	}
	.item-pop-head {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.item-pop-head strong {
		font-size: 0.8rem;
		color: var(--fg);
	}
	.item-pop-sub {
		font-size: 0.74rem;
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.item-pop-presets {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}
	.item-pop-chip {
		border: 1px solid var(--line);
		background: var(--surface-2);
		color: var(--fg);
		font: 600 0.75rem/1 var(--mono);
		padding: 5px 9px;
		border-radius: 7px;
		cursor: pointer;
	}
	.item-pop-chip:hover {
		border-color: var(--line-strong);
		background: var(--raised);
	}
	.item-pop-custom {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.item-pop-custom input {
		width: 64px;
		padding: 4px 8px;
		border-radius: 7px;
		border: 1px solid var(--line);
		background: var(--bg);
		color: var(--fg);
		font: 600 0.8rem/1.2 var(--mono);
	}
	.item-pop-unit {
		font-size: 0.76rem;
		color: var(--muted);
		margin-right: auto;
	}
	.item-pop-divider {
		height: 1px;
		background: var(--line);
		margin: 2px 0;
	}
	.item-pop-actions {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.item-pop-action {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		padding: 7px 9px;
		border-radius: 8px;
		border: 1px solid transparent;
		background: color-mix(in srgb, var(--surface-2) 65%, transparent);
		color: var(--fg);
		text-align: left;
		cursor: pointer;
	}
	.item-pop-action:hover {
		border-color: var(--line-strong);
		background: var(--raised);
	}
	.item-pop-action span {
		font: 600 0.8rem/1.2 var(--sans);
	}
	.item-pop-action small {
		font: 400 0.72rem/1.3 var(--sans);
		color: var(--muted);
		text-wrap: balance;
	}
	@media (max-width: 640px) {
		.gdoc-has-item-live .gdoc-surface :global(.gdoc-prose > ul[data-type='taskList'] > li > div > p:first-child) {
			padding-right: 78px;
		}
		.gdoc-has-item-live.gdoc-timer-running .gdoc-surface :global(.gdoc-prose > ul[data-type='taskList'] > li > div > p:first-child) {
			padding-right: 132px;
		}
		.item-add-label {
			display: none;
		}
	}
	.gdoc-append-btn {
		align-self: flex-start;
		margin-top: 2px;
		padding: 5px 6px;
		border: 0;
		background: transparent;
		color: var(--muted);
		font: 500 0.84rem/1.4 var(--sans);
		opacity: 0.7;
		cursor: pointer;
		border-radius: 6px;
		transition: opacity 0.14s ease, background-color 0.14s ease;
	}
	.gdoc-append-btn:hover {
		opacity: 1;
		background: color-mix(in srgb, var(--raised) 50%, transparent);
	}
	.gdoc-compact .gdoc-surface {
		min-height: 44px;
		padding: 6px 8px;
		background: transparent;
		border-color: transparent;
	}
	.gdoc-compact .gdoc-surface:focus-within {
		border-color: var(--line);
		background: color-mix(in srgb, var(--bg) 45%, var(--surface));
	}
	.gdoc-readonly .gdoc-surface {
		min-height: 0;
		padding: 2px 0;
		border-color: transparent;
		background: transparent;
		cursor: default;
	}
	.gdoc-present .gdoc-surface {
		font-size: var(--present-size, 1.35rem);
		line-height: 1.62;
		padding: 16px 18px;
		border-color: transparent;
		background: transparent;
	}
	.gdoc-present.gdoc-compact .gdoc-surface {
		padding: 6px 2px;
	}

	.gdoc-surface :global(.gdoc-prose) {
		outline: none;
		padding-left: 1.7em;
		font-size: 0.98rem;
		line-height: 1.6;
		color: var(--fg);
		word-break: break-word;
	}
	.gdoc-compact .gdoc-surface :global(.gdoc-prose) {
		padding-left: 0;
	}
	.gdoc-present .gdoc-surface :global(.gdoc-prose) {
		font-size: inherit;
		line-height: inherit;
	}
	.gdoc-surface :global(.gdoc-prose > *:first-child) {
		margin-top: 0;
	}
	.gdoc-surface :global(.gdoc-prose > *:last-child) {
		margin-bottom: 0;
	}
	.gdoc-surface :global(.gdoc-prose p) {
		margin: 0.35em 0;
	}
	.gdoc-surface :global(.gdoc-prose h1) {
		font-size: 1.45em;
		font-weight: 800;
		margin: 0.9em 0 0.35em;
		line-height: 1.25;
	}
	.gdoc-surface :global(.gdoc-prose h2) {
		font-size: 1.25em;
		font-weight: 750;
		margin: 0.85em 0 0.3em;
		line-height: 1.3;
	}
	.gdoc-surface :global(.gdoc-prose h3) {
		font-size: 1.08em;
		font-weight: 700;
		margin: 0.75em 0 0.25em;
		line-height: 1.35;
	}
	.gdoc-surface :global(.gdoc-prose a) {
		color: var(--blue, #60a5fa);
		text-decoration: underline;
		text-underline-offset: 2px;
		cursor: pointer;
	}
	.gdoc-surface :global(.gdoc-prose code) {
		font-family: var(--mono);
		font-size: 0.88em;
		padding: 1px 5px;
		border-radius: 4px;
		background: var(--raised);
	}
	.gdoc-surface :global(.gdoc-prose hr) {
		border: 0;
		border-top: 1px solid var(--line);
		margin: 0.9em 0;
	}
	.gdoc-surface :global(.gdoc-prose img) {
		display: block;
		max-width: 100%;
		max-height: 460px;
		height: auto;
		margin: 0.65em 0;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: var(--surface-2);
	}
	.gdoc-surface :global(.gdoc-prose img.ProseMirror-selectednode) {
		outline: 2px solid var(--blue, #60a5fa);
		outline-offset: 2px;
	}
	.gdoc-upload-err {
		margin: 0;
		font-size: 0.82rem;
		color: var(--bad, #f87171);
	}

	/* Standard bullet & numbered lists */
	.gdoc-surface :global(.gdoc-prose ul:not([data-type='taskList'])) {
		list-style: disc;
		padding-left: 1.45em;
		margin: 0.35em 0;
	}
	.gdoc-surface :global(.gdoc-prose ul:not([data-type='taskList']) ul) {
		list-style: circle;
		margin: 0.15em 0;
	}
	.gdoc-surface :global(.gdoc-prose ul:not([data-type='taskList']) ul ul) {
		list-style: square;
	}
	.gdoc-surface :global(.gdoc-prose ol) {
		list-style: decimal;
		padding-left: 1.55em;
		margin: 0.35em 0;
	}
	.gdoc-surface :global(.gdoc-prose li) {
		margin: 0.2em 0;
	}
	.gdoc-surface :global(.gdoc-prose li > p) {
		margin: 0.15em 0;
	}

	/* TipTap Checklist (TaskList / TaskItem) — note TipTap v3 live NodeView puts data-checked on <li> without data-type */
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList']) {
		list-style: none;
		padding-left: 0;
		margin: 0.25em 0;
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] ul[data-type='taskList']) {
		padding-left: 1.55em;
		margin: 0.2em 0;
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] > li) {
		display: flex;
		align-items: flex-start;
		gap: 0.65em;
		margin: 0;
		padding: 8px 0;
		border-bottom: 1px solid color-mix(in srgb, var(--line) 45%, transparent);
	}
	.gdoc-surface :global(.gdoc-prose > ul[data-type='taskList'] > li) {
		margin-left: -1.7em;
	}
	.gdoc-compact .gdoc-surface :global(.gdoc-prose > ul[data-type='taskList'] > li) {
		margin-left: 0;
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] > li:last-child) {
		border-bottom: 0;
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] ul[data-type='taskList'] > li) {
		padding: 4px 0;
		border-bottom: 0;
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] > li > label) {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		margin: 0.28em 0 0;
		padding: 0;
		user-select: none;
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] > li > label > span) {
		display: none;
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] > li > label input[type='checkbox']) {
		appearance: none;
		-webkit-appearance: none;
		width: 1.05em;
		height: 1.05em;
		margin: 0;
		border-radius: 50%;
		border: 1.5px solid color-mix(in srgb, var(--muted) 55%, var(--line));
		background: transparent;
		cursor: pointer;
		position: relative;
		transition: background-color 0.14s ease, border-color 0.14s ease;
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] > li > label input[type='checkbox']:hover) {
		border-color: var(--fg);
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] > li > label input[type='checkbox']:checked) {
		background: color-mix(in srgb, var(--good, #34d399) 22%, var(--surface));
		border-color: color-mix(in srgb, var(--good, #34d399) 65%, var(--line));
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] > li > label input[type='checkbox']:checked::after) {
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
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] > li > div) {
		flex: 1 1 auto;
		min-width: 0;
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] > li > div > p:first-child) {
		margin-top: 0;
	}
	.gdoc-surface :global(.gdoc-prose ul[data-type='taskList'] > li[data-checked='true'] > div > p) {
		text-decoration: line-through;
		text-decoration-color: color-mix(in srgb, var(--muted) 55%, transparent);
		color: var(--muted);
		opacity: 0.7;
	}

	/* During-meeting blue note callout (blockquote) */
	.gdoc-surface :global(.gdoc-prose blockquote) {
		margin: 0.45em 0;
		padding: 6px 12px;
		border-left: 3px solid var(--blue, #60a5fa);
		background: color-mix(in srgb, var(--blue-surface, rgba(59, 130, 246, 0.12)) 65%, transparent);
		color: color-mix(in srgb, var(--blue, #60a5fa) 62%, var(--fg));
		border-radius: 0 8px 8px 0;
	}

	/* Placeholder */
	.gdoc-surface :global(.gdoc-prose p.is-editor-empty:first-child::before) {
		content: attr(data-placeholder);
		float: left;
		color: var(--muted);
		opacity: 0.55;
		pointer-events: none;
		height: 0;
	}
</style>
