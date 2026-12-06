<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { Editor } from '@tiptap/core';
	import { DOMSerializer } from '@tiptap/pm/model';
	import { TextSelection } from '@tiptap/pm/state';
	import Image from '@tiptap/extension-image';
	import Placeholder from '@tiptap/extension-placeholder';
	import TaskItem from '@tiptap/extension-task-item';
	import TaskList from '@tiptap/extension-task-list';
	import StarterKit from '@tiptap/starter-kit';
	import { toEditorHtml } from '$lib/doc-html';
	import { renderInline } from '$lib/markdown';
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
		readOnly = false,
		showToolbar = true,
		compact = false,
		placeholder = '',
		onChange,
		onSaveNow,
		onActionCreated,
		onStartVote,
		onStartInput,
		onStartTimer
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
		showToolbar?: boolean;
		compact?: boolean;
		placeholder?: string;
		onChange?: (nextHtml: string, immediate?: boolean) => void;
		onSaveNow?: () => void;
		onActionCreated?: () => void;
		onStartVote?: (prompt: string) => void;
		onStartInput?: (prompt: string) => void;
		onStartTimer?: (label: string) => void;
	} = $props();

	let mountEl: HTMLDivElement | null = $state(null);
	let editor: Editor | null = $state(null);
	// Reactive tick counter bumped on every TipTap transaction so toolbar active states stay live.
	let txTick = $state(0);
	let lastSynced = '';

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
			lastSynced = next;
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
		slashQuery = '';
		slashLine = currentParagraphText(ed);
		slashOpen = true;
	}

	function closeSlash() {
		slashOpen = false;
		slashQuery = '';
		tick().then(() => editor?.commands.focus());
	}

	function insertFromSlash(inserted: string) {
		const ed = editor;
		slashOpen = false;
		slashQuery = '';
		if (!ed) return;

		if (inserted === '- ') {
			toggleListSmart(ed, 'bulletList');
			return;
		}
		if (inserted === '- [ ] ') {
			ed.chain().focus().toggleTaskList().run();
			return;
		}
		if (inserted === '> ') {
			ed.chain().focus().toggleBlockquote().run();
			return;
		}
		if (inserted === '> **Decision:** ') {
			ed.chain().focus().setBlockquote().insertContent('<strong>Decision:</strong> ').run();
			return;
		}
		if (inserted === '### ') {
			ed.chain().focus().toggleHeading({ level: 3 }).run();
			return;
		}
		if (inserted === '\n---\n') {
			ed.chain().focus().setHorizontalRule().run();
			return;
		}

		// Handle inline image insertions from /upload (![alt](url))
		const imgMatches = Array.from(inserted.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g));
		if (imgMatches.length) {
			let chain = ed.chain().focus();
			for (const m of imgMatches) {
				chain = chain.setImage({ src: m[2], alt: m[1] || 'image' });
			}
			const remainder = inserted.replace(/!\[[^\]]*\]\([^)\s]+\)/g, '').trim();
			if (remainder) {
				chain = chain.insertContent(`${renderInline(remainder)}&nbsp;`);
			}
			chain.run();
			const next = normalizeHtml(ed.getHTML());
			lastSynced = next;
			onChange?.(next, true);
			return;
		}

		// Convert inline link/text insertions (from Hub link picker, file upload, timestamp, or AI) to rich HTML.
		const html = renderInline(inserted.trimEnd());
		ed.chain().focus().insertContent(`${html}&nbsp;`).run();
		const next = normalizeHtml(ed.getHTML());
		lastSynced = next;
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
		lastSynced = next;
		onChange?.(next, true);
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
		lastSynced = normalizeHtml(initialHtml);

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
						lastSynced = next;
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
			onTransaction() {
				txTick++;
			},
			onUpdate({ editor: updated }) {
				const next = normalizeHtml(updated.getHTML());
				if (next !== lastSynced) {
					lastSynced = next;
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
		updateStickyTop();
		window.addEventListener('resize', updateStickyTop, { passive: true });
		let ro: ResizeObserver | null = null;
		const sidebar = document.querySelector<HTMLElement>('.sidebar');
		if (sidebar && typeof ResizeObserver !== 'undefined') {
			ro = new ResizeObserver(updateStickyTop);
			ro.observe(sidebar);
		}
		return () => {
			window.removeEventListener('resize', updateStickyTop);
			ro?.disconnect();
		};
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

	// Sync external value changes (initial load or switching meetings) without interrupting typing.
	$effect(() => {
		const ed = editor;
		if (!ed) return;
		const incoming = toEditorHtml(value);
		const norm = normalizeHtml(incoming);
		if (norm !== lastSynced && !ed.isFocused) {
			lastSynced = norm;
			ed.commands.setContent(incoming || '', { emitUpdate: false });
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

<div class="gdoc-wrap" class:gdoc-present={inPresent} class:gdoc-readonly={readOnly} class:gdoc-compact={compact}>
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
			</div>
			</div>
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

	<div class="gdoc-surface" bind:this={mountEl}></div>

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

	.gdoc-surface {
		min-height: 120px;
		padding: 4px 2px;
		cursor: text;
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
