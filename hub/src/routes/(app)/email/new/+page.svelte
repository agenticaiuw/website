<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { fileLimit } from '$lib/actions.js';
	import { addDays, todayIn } from '$lib/dates';
	import type { PageData } from './$types';

	// WYSIWYG email composer (Gmail/Outlook style) with live recipient preview and inline images.
	let { data }: { data: PageData } = $props();
	const init = () => ({ to: data.initialTo, subject: data.initialSubject });

	type Audience = '' | 'members' | 'students';
	type InlineImg = { cid: string; file: File; previewUrl: string; dataUrl?: string };
	type SavedDraft = {
		to: string;
		cc: string;
		bcc: string;
		audience: Audience;
		subject: string;
		html: string;
		showCc: boolean;
		showBcc: boolean;
		images?: { cid: string; name: string; type: string; dataUrl: string }[];
	};
	const DRAFT_KEY = 'hub:email-draft:new';

	let to = $state(init().to);
	let cc = $state('');
	let bcc = $state('');
	let audience = $state<Audience>('');
	let subject = $state(init().subject);
	let showCc = $state(false);
	let showBcc = $state(false);
	let later = $state(false);
	let previewMode = $state(false);
	let previewHtml = $state('');
	let bodyEmpty = $state(true);
	let bodyError = $state('');
	let draftSaved = $state(false);
	let draftReady = false;
	let saveTimer: ReturnType<typeof setTimeout> | null = null;
	let sending = $state<false | 'send' | 'schedule'>(false);
	let inlineImages = $state<InlineImg[]>([]);
	let draggingImg = $state(false);
	let imgCounter = 0;

	let toEl = $state<HTMLInputElement>();
	let ccEl = $state<HTMLInputElement>();
	let bccEl = $state<HTMLInputElement>();
	let subjectEl = $state<HTMLInputElement>();
	let editorEl = $state<HTMLDivElement>();
	let imgInputEl = $state<HTMLInputElement>();

	const backHref = $derived(data.show === 'open' ? '/email' : `/email?show=${data.show}`);
	const actionSuffix = $derived(data.show === 'open' ? '' : `&show=${data.show}`);
	// Outlook's first Schedule send choice: tomorrow, 8 AM.
	const tomorrow = $derived(`${addDays(todayIn(data.zone), 1)}T08:00`);

	function fileToDataUrl(file: File): Promise<string> {
		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
			reader.onerror = () => reject(reader.error);
			reader.readAsDataURL(file);
		});
	}

	async function dataUrlToFile(dataUrl: string, name: string, type: string): Promise<File> {
		const res = await fetch(dataUrl);
		const blob = await res.blob();
		return new File([blob], name, { type: type || blob.type || 'image/png' });
	}

	function clearDraft() {
		if (saveTimer) clearTimeout(saveTimer);
		draftSaved = false;
		try {
			localStorage.removeItem(DRAFT_KEY);
		} catch {
			// ignore storage errors
		}
	}

	function persistDraftNow() {
		if (!draftReady) return;
		const { html, text, activeCids } = serializeEditor();
		const hasAnything = !!(to.trim() || cc.trim() || bcc.trim() || audience || subject.trim() || text || activeCids.size);
		if (!hasAnything) {
			clearDraft();
			return;
		}
		const savedImages = inlineImages
			.filter((img) => activeCids.has(img.cid) && img.dataUrl)
			.map((img) => ({ cid: img.cid, name: img.file.name, type: img.file.type, dataUrl: img.dataUrl! }));
		const payload: SavedDraft = { to, cc, bcc, audience, subject, html, showCc, showBcc, images: savedImages };
		try {
			localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
			draftSaved = true;
		} catch {
			// If embedded images exceed localStorage quota, still save the text & recipients so writing is never lost.
			try {
				localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...payload, images: [] }));
				draftSaved = true;
			} catch {
				// ignore
			}
		}
	}

	function scheduleDraftSave() {
		if (!draftReady) return;
		if (saveTimer) clearTimeout(saveTimer);
		saveTimer = setTimeout(persistDraftNow, 250);
	}

	$effect(() => {
		// Track reactive header fields so edits to To/Cc/Bcc/Subject/Audience autosave immediately.
		void [to, cc, bcc, audience, subject, showCc, showBcc, inlineImages.length];
		scheduleDraftSave();
	});

	onMount(() => {
		const restore = async () => {
			if (!data.initialTo && !data.initialSubject) {
				try {
					const raw = localStorage.getItem(DRAFT_KEY);
					if (raw) {
						const d = JSON.parse(raw) as Partial<SavedDraft>;
						if (typeof d.to === 'string') to = d.to;
						if (typeof d.cc === 'string') cc = d.cc;
						if (typeof d.bcc === 'string') bcc = d.bcc;
						if (d.audience === 'members' || d.audience === 'students') audience = d.audience;
						if (typeof d.subject === 'string') subject = d.subject;
						if (d.showCc || d.cc) showCc = true;
						if (d.showBcc || d.bcc) showBcc = true;

						const restoredImgs: InlineImg[] = [];
						const urlByCid = new Map<string, string>();
						for (const item of d.images ?? []) {
							if (!item?.cid || !item?.dataUrl) continue;
							try {
								const file = await dataUrlToFile(item.dataUrl, item.name || `${item.cid}.png`, item.type || 'image/png');
								const previewUrl = URL.createObjectURL(file);
								restoredImgs.push({ cid: item.cid, file, previewUrl, dataUrl: item.dataUrl });
								urlByCid.set(item.cid, previewUrl);
								const num = Number(item.cid.replace(/^img-/, ''));
								if (Number.isFinite(num) && num > imgCounter) imgCounter = num;
							} catch {
								// skip broken image
							}
						}
						if (restoredImgs.length) inlineImages = restoredImgs;
						if (editorEl && typeof d.html === 'string' && d.html.trim()) {
							editorEl.innerHTML = d.html;
							for (const img of editorEl.querySelectorAll('img')) {
								const src = img.getAttribute('src') ?? '';
								const cid = src.startsWith('cid:') ? src.slice(4) : '';
								const blobUrl = cid ? urlByCid.get(cid) : undefined;
								if (cid && blobUrl) {
									img.setAttribute('src', blobUrl);
									img.setAttribute('data-cid', cid);
									img.className = 'inline-img';
								} else if (src.startsWith('cid:')) {
									img.remove();
								}
							}
							syncEditorState();
						}
						draftSaved = true;
					}
				} catch {
					// ignore corrupt localStorage
				}
			}
			draftReady = true;
			if (!to && !audience) toEl?.focus({ preventScroll: true });
			else if (!subject) subjectEl?.focus({ preventScroll: true });
			else editorEl?.focus({ preventScroll: true });
		};
		void restore();
		const flush = () => persistDraftNow();
		window.addEventListener('beforeunload', flush);
		window.addEventListener('pagehide', flush);
		return () => {
			window.removeEventListener('beforeunload', flush);
			window.removeEventListener('pagehide', flush);
		};
	});

	onDestroy(() => {
		if (saveTimer) clearTimeout(saveTimer);
		for (const img of inlineImages) URL.revokeObjectURL(img.previewUrl);
	});

	const NEWSLETTER_GROUP = 'agenticaiuw@g-groups.wisc.edu';
	const hasNewsletterGroup = $derived(to.toLowerCase().includes(NEWSLETTER_GROUP));

	function stripNewsletterFromTo() {
		to = to
			.split(/[,;]+/)
			.map((s) => s.trim())
			.filter((s) => s && s.toLowerCase() !== NEWSLETTER_GROUP)
			.join(', ');
	}

	async function toggleAudience(kind: 'members' | 'students') {
		if (audience === kind) {
			audience = '';
			return;
		}
		audience = kind;
		if (hasNewsletterGroup) stripNewsletterFromTo();
		await tick();
		if (!subject) subjectEl?.focus();
		else editorEl?.focus();
	}

	async function toggleNewsletterGroup() {
		if (hasNewsletterGroup) {
			stripNewsletterFromTo();
			return;
		}
		audience = '';
		to = to.trim() ? `${to.trim()}, ${NEWSLETTER_GROUP}` : NEWSLETTER_GROUP;
		await tick();
		if (!subject) subjectEl?.focus();
		else editorEl?.focus();
	}

	async function revealCc() {
		showCc = true;
		await tick();
		ccEl?.focus();
	}

	async function revealBcc() {
		showBcc = true;
		await tick();
		bccEl?.focus();
	}

	function syncEditorState() {
		if (!editorEl) return;
		const hasText = (editorEl.textContent ?? '').trim().length > 0;
		const liveCids = new Set(Array.from(editorEl.querySelectorAll('img[data-cid]')).map((el) => el.getAttribute('data-cid') ?? ''));
		bodyEmpty = !hasText && liveCids.size === 0;
		if (!bodyEmpty) bodyError = '';
		// Prune any inline images the user deleted via Backspace/Delete.
		const removed = inlineImages.filter((img) => !liveCids.has(img.cid));
		if (removed.length) {
			for (const img of removed) URL.revokeObjectURL(img.previewUrl);
			inlineImages = inlineImages.filter((img) => liveCids.has(img.cid));
		}
		scheduleDraftSave();
	}

	function execFormat(cmd: string, value?: string) {
		if (!editorEl) return;
		previewMode = false;
		editorEl.focus();
		document.execCommand(cmd, false, value);
		syncEditorState();
	}

	function promptLink() {
		if (!editorEl) return;
		previewMode = false;
		editorEl.focus();
		const sel = window.getSelection();
		const selectedText = sel?.toString().trim() ?? '';
		const raw = window.prompt('Link URL (https://…)', 'https://');
		if (!raw) return;
		const url = raw.trim();
		if (!/^https?:\/\/|^mailto:/i.test(url)) return;
		if (selectedText) {
			document.execCommand('createLink', false, url);
		} else {
			const a = document.createElement('a');
			a.href = url;
			a.textContent = url;
			insertNodeAtCaret(a);
		}
		syncEditorState();
	}

	function insertNodeAtCaret(node: Node) {
		if (!editorEl) return;
		editorEl.focus();
		const sel = window.getSelection();
		if (sel && sel.rangeCount > 0 && editorEl.contains(sel.anchorNode)) {
			const range = sel.getRangeAt(0);
			range.deleteContents();
			range.insertNode(node);
			range.setStartAfter(node);
			range.collapse(true);
			sel.removeAllRanges();
			sel.addRange(range);
		} else {
			editorEl.appendChild(node);
		}
	}

	async function insertImages(fileList: FileList | File[]) {
		const imgs = Array.from(fileList).filter((f) => f.type.startsWith('image/') && f.size > 0);
		if (!imgs.length || !editorEl) return;
		previewMode = false;
		await tick();
		editorEl.focus();
		const added: InlineImg[] = [];
		for (const file of imgs) {
			imgCounter += 1;
			const cid = `img-${imgCounter}`;
			const previewUrl = URL.createObjectURL(file);
			const dataUrl = file.size <= 3 * 1024 * 1024 ? await fileToDataUrl(file).catch(() => undefined) : undefined;
			added.push({ cid, file, previewUrl, dataUrl });
			const img = document.createElement('img');
			img.src = previewUrl;
			img.alt = file.name || `image-${imgCounter}.png`;
			img.setAttribute('data-cid', cid);
			img.className = 'inline-img';
			insertNodeAtCaret(img);
			const br = document.createElement('br');
			insertNodeAtCaret(br);
		}
		inlineImages = [...inlineImages, ...added];
		syncEditorState();
	}

	function removeInlineImage(cid: string) {
		const found = inlineImages.find((i) => i.cid === cid);
		if (found) URL.revokeObjectURL(found.previewUrl);
		inlineImages = inlineImages.filter((i) => i.cid !== cid);
		if (editorEl) {
			for (const el of editorEl.querySelectorAll(`img[data-cid="${CSS.escape(cid)}"]`)) {
				el.remove();
			}
			syncEditorState();
		}
	}

	function handleEditorKeydown(e: KeyboardEvent) {
		if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
		const key = e.key.toLowerCase();
		if (key === 'b') {
			e.preventDefault();
			execFormat('bold');
		} else if (key === 'i') {
			e.preventDefault();
			execFormat('italic');
		} else if (key === 'u') {
			e.preventDefault();
			execFormat('underline');
		} else if (key === 'k') {
			e.preventDefault();
			promptLink();
		}
	}

	function handlePaste(e: ClipboardEvent) {
		const items = Array.from(e.clipboardData?.items ?? []);
		const files = items
			.filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
			.map((it) => it.getAsFile())
			.filter((f): f is File => !!f);
		if (files.length) {
			e.preventDefault();
			e.stopPropagation();
			void insertImages(files);
			return;
		}
		// Paste plain text cleanly so external background colors/fonts don't pollute the email.
		const plain = e.clipboardData?.getData('text/plain');
		if (plain !== undefined) {
			e.preventDefault();
			e.stopPropagation();
			document.execCommand('insertText', false, plain);
			syncEditorState();
		}
	}

	function handleDrop(e: DragEvent) {
		draggingImg = false;
		const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'));
		if (files.length) {
			e.preventDefault();
			e.stopPropagation();
			void insertImages(files);
		}
	}

	/** Converts the WYSIWYG DOM into clean sendable HTML (using cid: URLs) + readable Markdown/plain text. */
	function serializeEditor(): { html: string; text: string; activeCids: Set<string> } {
		if (!editorEl) return { html: '', text: '', activeCids: new Set() };
		const clone = editorEl.cloneNode(true) as HTMLDivElement;
		const activeCids = new Set<string>();
		for (const img of clone.querySelectorAll('img[data-cid]')) {
			const cid = img.getAttribute('data-cid') ?? '';
			if (!cid) {
				img.remove();
				continue;
			}
			activeCids.add(cid);
			img.setAttribute('src', `cid:${cid}`);
			img.removeAttribute('data-cid');
			img.removeAttribute('class');
		}
		const html = clone.innerHTML.trim();

		const toText = (node: Node): string => {
			if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
			if (node.nodeType !== Node.ELEMENT_NODE) return '';
			const el = node as HTMLElement;
			const tag = el.tagName.toLowerCase();
			if (tag === 'br') return '\n';
			if (tag === 'img') {
				const src = el.getAttribute('src') ?? '';
				const alt = el.getAttribute('alt') || 'image';
				return src.startsWith('cid:') ? `\n![${alt}](${src})\n` : '';
			}
			const inner = Array.from(el.childNodes).map(toText).join('');
			if (tag === 'strong' || tag === 'b') return inner.trim() ? `**${inner}**` : inner;
			if (tag === 'em' || tag === 'i') return inner.trim() ? `*${inner}*` : inner;
			if (tag === 'a') {
				const href = el.getAttribute('href') ?? '';
				return href && inner.trim() ? `[${inner.trim()}](${href})` : inner;
			}
			if (tag === 'li') return `- ${inner.trim()}\n`;
			if (tag === 'ul' || tag === 'ol') return `\n${inner}\n`;
			if (tag === 'p' || tag === 'div' || /^h[1-4]$/.test(tag)) return `${inner}\n`;
			return inner;
		};
		const text = Array.from(clone.childNodes)
			.map(toText)
			.join('')
			.replace(/\n{3,}/g, '\n\n')
			.trim();
		return { html, text, activeCids };
	}

	function togglePreview() {
		if (!previewMode && editorEl) {
			previewHtml = editorEl.innerHTML;
		}
		previewMode = !previewMode;
	}

	const recipientSummary = $derived.by(() => {
		const parts: string[] = [];
		if (to.trim()) parts.push(`To: ${to.trim()}`);
		if (cc.trim()) parts.push(`Cc: ${cc.trim()}`);
		const bccParts: string[] = [];
		if (audience === 'members') bccParts.push(`Official members (${data.memberCount})`);
		else if (audience === 'students') bccParts.push(`Students — no ForwardFest (${data.studentCount})`);
		if (bcc.trim()) bccParts.push(bcc.trim());
		if (bccParts.length) parts.push(`Bcc: ${bccParts.join(', ')}`);
		return parts;
	});

	// Keeps the draft in place if validation or sending fails; serializes WYSIWYG HTML + active inline images.
	const submit: SubmitFunction = ({ formData, submitter, cancel }) => {
		syncEditorState();
		const { html, text, activeCids } = serializeEditor();
		if (!text && activeCids.size === 0) {
			bodyError = 'Write a message or insert an image before sending.';
			previewMode = false;
			editorEl?.focus();
			cancel();
			return;
		}
		formData.set('text', text || '[Image]');
		formData.set('html', html);
		for (const img of inlineImages) {
			if (!activeCids.has(img.cid)) continue;
			formData.append('inline_image', img.file, img.file.name || `${img.cid}.png`);
			formData.append('inline_cid', img.cid);
		}
		sending = submitter?.getAttribute('formaction')?.includes('schedule') ? 'schedule' : 'send';
		return async ({ result, update }) => {
			sending = false;
			if (result.type === 'redirect' && /[?&]ok=/.test(result.location)) {
				clearDraft();
			}
			await update();
		};
	};
</script>

<input
	bind:this={imgInputEl}
	type="file"
	accept="image/*"
	multiple
	style="display: none;"
	onchange={(e) => {
		if (e.currentTarget.files?.length) void insertImages(e.currentTarget.files);
		e.currentTarget.value = '';
	}}
/>

<div class="read card">
	<header class="read-head">
		<div class="head-row">
			<a class="btn ghost back" href={backHref}>Back</a>
			<h2 class="title">New email</h2>
			{#if draftSaved}<span class="muted small">Draft saved</span>{/if}
			<span class="muted small from">From {data.address}</span>
		</div>
	</header>

	<form class="compose" method="post" action="?/send{actionSuffix}" enctype="multipart/form-data" use:enhance={submit}>
		{#if !data.configured && !data.dev}
			<p class="flash err small">Email isn’t connected yet: the Worker has no EMAIL sending binding. Until it does, nothing is delivered.</p>
		{/if}
		<div class="addr">
			<label for="compose-to">To</label>
			<input
				id="compose-to"
				name="to"
				bind:this={toEl}
				bind:value={to}
				required={!bcc.trim() && !audience}
				autocomplete="off"
				placeholder={audience ? 'Optional (sending via private Bcc)' : 'name@example.com'}
			/>
			<span class="toggles">
				{#if !showCc}<button type="button" class="link-btn" onclick={revealCc}>Cc</button>{/if}
				{#if !showBcc && !audience}<button type="button" class="link-btn" onclick={revealBcc}>Bcc</button>{/if}
			</span>
		</div>
		<div class="quick-groups" role="group" aria-label="Quick recipient groups">
			{#if data.memberCount > 0}
				<button
					type="button"
					class="group-pill"
					class:active={audience === 'members'}
					title="Active official club members (private Bcc)"
					onclick={() => toggleAudience('members')}
				>
					{audience === 'members' ? `Official members (${data.memberCount}) ✓` : `+ Official members (${data.memberCount})`}
				</button>
			{/if}
			{#if data.studentCount > 0}
				<button
					type="button"
					class="group-pill"
					class:active={audience === 'students'}
					title="Official members + newsletter signups excluding ForwardFest-only non-students (private Bcc)"
					onclick={() => toggleAudience('students')}
				>
					{audience === 'students' ? `Students (${data.studentCount}) ✓` : `+ Students (${data.studentCount})`}
				</button>
			{/if}
			<button
				type="button"
				class="group-pill"
				class:active={hasNewsletterGroup}
				title="Everyone on the Google Group newsletter (including ForwardFest)"
				onclick={toggleNewsletterGroup}
			>
				{hasNewsletterGroup ? 'Newsletter (all) ✓' : '+ Newsletter (all)'}
			</button>
		</div>
		{#if showCc}
			<div class="addr">
				<label for="compose-cc">Cc</label>
				<input id="compose-cc" name="cc" bind:this={ccEl} bind:value={cc} autocomplete="off" />
			</div>
		{/if}
		{#if showBcc || audience}
			<div class="addr bcc-row">
				<label for="compose-bcc">Bcc</label>
				<div class="bcc-box">
					{#if audience}
						<input type="hidden" name="audience" value={audience} />
						<span class="member-chip">
							{audience === 'students' ? `Students — no ForwardFest (${data.studentCount})` : `Official members (${data.memberCount})`}
							<button type="button" class="chip-x" aria-label="Remove group" onclick={() => (audience = '')}>×</button>
						</span>
					{/if}
					<input
						id="compose-bcc"
						name="bcc"
						bind:this={bccEl}
						bind:value={bcc}
						autocomplete="off"
						placeholder={audience ? 'Add more Bcc…' : ''}
					/>
				</div>
			</div>
		{/if}
		<div class="addr">
			<label for="compose-subject">Subject</label>
			<input id="compose-subject" name="subject" bind:this={subjectEl} bind:value={subject} required maxlength={500} autocomplete="off" />
		</div>

		<div class="body-tools">
			<button type="button" class="btn small ghost fmt-btn" title="Bold (⌘B)" onmousedown={(e) => e.preventDefault()} onclick={() => execFormat('bold')}><strong>B</strong></button>
			<button type="button" class="btn small ghost fmt-btn" title="Italic (⌘I)" onmousedown={(e) => e.preventDefault()} onclick={() => execFormat('italic')}><em>I</em></button>
			<button type="button" class="btn small ghost fmt-btn" title="Underline (⌘U)" onmousedown={(e) => e.preventDefault()} onclick={() => execFormat('underline')}><u>U</u></button>
			<button type="button" class="btn small ghost" title="Bullet list" onmousedown={(e) => e.preventDefault()} onclick={() => execFormat('insertUnorderedList')}>• List</button>
			<button type="button" class="btn small ghost" title="Insert link (⌘K)" onmousedown={(e) => e.preventDefault()} onclick={promptLink}>Link</button>
			<button type="button" class="btn small ghost" onclick={() => imgInputEl?.click()}>+ Image</button>
			<button type="button" class="btn small {previewMode ? 'primary' : 'ghost'} preview-toggle" onclick={togglePreview}>
				{previewMode ? 'Back to edit' : 'Preview email'}
			</button>
		</div>

		<div
			class="rich-editor"
			class:is-empty={bodyEmpty}
			class:drag-over={draggingImg}
			hidden={previewMode}
			contenteditable="true"
			role="textbox"
			tabindex="0"
			aria-multiline="true"
			aria-label="Message"
			data-placeholder="Write your email… (⌘B bold, ⌘I italic, paste or drag images)"
			bind:this={editorEl}
			oninput={syncEditorState}
			onkeydown={handleEditorKeydown}
			onpaste={handlePaste}
			ondragover={(e) => {
				if (Array.from(e.dataTransfer?.items ?? []).some((i) => i.type.startsWith('image/'))) {
					e.preventDefault();
					draggingImg = true;
				}
			}}
			ondragleave={() => (draggingImg = false)}
			ondrop={handleDrop}
		></div>

		{#if previewMode}
			<div class="email-preview-card" aria-label="Email preview">
				<div class="preview-meta">
					<div><strong>Agentic AI UW</strong> <span class="preview-muted">&lt;{data.address}&gt;</span></div>
					{#each recipientSummary as line}
						<div class="preview-muted">{line}</div>
					{/each}
					<div class="preview-subject">{subject || '(no subject)'}</div>
				</div>
				<div class="preview-body">
					{#if previewHtml.trim()}
						{@html previewHtml}
					{:else}
						<p class="preview-muted">(empty message)</p>
					{/if}
				</div>
			</div>
		{/if}

		{#if bodyError}<p class="bad small" style="margin: 0;">{bodyError}</p>{/if}

		{#if inlineImages.length > 0 && !previewMode}
			<div class="inline-strip" aria-label="Inline images">
				{#each inlineImages as img (img.cid)}
					<div class="inline-thumb">
						<img src={img.previewUrl} alt={img.file.name} />
						<span class="inline-name" title={img.file.name}>{img.file.name}</span>
						<button type="button" class="chip-x" aria-label="Remove {img.file.name}" onclick={() => removeInlineImage(img.cid)}>×</button>
					</div>
				{/each}
			</div>
		{/if}
		<label class="field">
			<span>Files <span class="muted small">(optional attachments, under 18 MB together)</span></span>
			<input type="file" name="file" multiple use:fileLimit={18 * 1024 * 1024} />
		</label>
		<div class="send-row">
			<span class="split">
				<button class="btn primary" disabled={!!sending}>{sending === 'send' ? 'Sending…' : 'Send'}</button>
				<button type="button" class="btn primary caret" title="Schedule send" aria-label="Schedule send" aria-expanded={later} onclick={() => (later = !later)}>
					<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="m6 9 6 6 6-6" />
					</svg>
				</button>
			</span>
			<a class="btn ghost" href={backHref} onclick={clearDraft}>Discard</a>
		</div>
		{#if later}
			<div class="later">
				<label class="field">
					<span>Schedule send</span>
					<input type="datetime-local" name="send_at" value={tomorrow} />
				</label>
				<button class="btn" formaction="?/schedule{actionSuffix}" disabled={!!sending}>{sending === 'schedule' ? 'Scheduling…' : 'Schedule send'}</button>
			</div>
		{/if}
	</form>
</div>

<style>
	.read {
		padding: 0;
		min-width: 0;
	}
	.read-head {
		position: sticky;
		top: 0;
		z-index: 1;
		padding: 12px 16px;
		background: var(--surface);
		border-bottom: 1px solid var(--line);
		border-radius: var(--radius) var(--radius) 0 0;
	}
	.head-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 12px;
	}
	.head-row .btn {
		min-height: 32px;
		padding: 0 11px;
	}
	.title {
		margin: 0;
		font: 600 19px/1.36 var(--display);
	}
	.from {
		margin-left: auto;
	}
	@container (min-width: 760px) {
		.back {
			display: none;
		}
	}
	.compose {
		display: grid;
		gap: 10px;
		padding: 14px 16px 16px;
	}
	.compose .flash {
		margin: 0;
	}
	.addr {
		display: flex;
		align-items: center;
		gap: 10px;
		border-bottom: 1px solid var(--line-strong);
	}
	.addr label {
		flex: none;
		width: 56px;
		color: var(--muted);
		font-size: 14px;
	}
	.addr input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: transparent;
		box-shadow: none;
		padding-inline: 0;
	}
	.addr input:focus {
		outline: none;
	}
	.addr:focus-within {
		border-bottom-color: var(--accent);
	}
	.toggles {
		display: flex;
		gap: 10px;
		font-size: 14px;
	}
	.quick-groups {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		padding-left: 66px;
	}
	.group-pill {
		display: inline-flex;
		align-items: center;
		padding: 4px 10px;
		border-radius: 999px;
		border: 1px solid var(--line-strong);
		background: var(--surface-2);
		color: var(--muted);
		font: 500 12.5px/1.2 var(--sans);
		cursor: pointer;
		transition: color 0.12s, background-color 0.12s, border-color 0.12s;
	}
	.group-pill:hover {
		color: var(--fg);
		border-color: var(--faint);
	}
	.group-pill.active {
		color: var(--fg);
		background: color-mix(in srgb, var(--accent) 18%, var(--surface-2));
		border-color: color-mix(in srgb, var(--accent) 55%, var(--line));
	}
	.bcc-row {
		align-items: flex-start;
		padding-block: 4px;
	}
	.bcc-row label {
		padding-top: 8px;
	}
	.bcc-box {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.bcc-box input {
		flex: 1 1 120px;
		min-height: 34px;
	}
	.member-chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 3px 6px 3px 10px;
		border-radius: 999px;
		background: var(--surface-3);
		color: var(--fg);
		font: 500 13px/1.25 var(--sans);
		max-width: 100%;
	}
	.chip-x {
		display: inline-grid;
		place-items: center;
		width: 20px;
		height: 20px;
		padding: 0;
		border: 0;
		border-radius: 999px;
		background: none;
		color: var(--muted);
		font-size: 15px;
		line-height: 1;
		cursor: pointer;
	}
	.chip-x:hover {
		background: var(--surface-2);
		color: var(--fg);
	}
	.body-tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.fmt-btn {
		min-width: 30px;
		padding-inline: 8px;
	}
	.preview-toggle {
		margin-left: auto;
	}
	.rich-editor {
		position: relative;
		min-height: 240px;
		max-height: 60vh;
		overflow-y: auto;
		overflow-x: hidden;
		padding: 12px 14px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--line-strong);
		background: var(--bg);
		color: var(--fg);
		font: 15px/1.55 var(--sans);
		overflow-wrap: anywhere;
		word-break: break-word;
		box-shadow: var(--shadow-sm);
		transition: border-color 0.12s, box-shadow 0.12s;
	}
	.rich-editor:focus {
		outline: none;
		border-color: var(--accent);
		box-shadow: var(--ring);
	}
	.rich-editor.drag-over {
		border-color: var(--accent);
		box-shadow: var(--ring);
	}
	.rich-editor.is-empty::before {
		content: attr(data-placeholder);
		color: var(--faint);
		pointer-events: none;
	}
	.rich-editor :global(img.inline-img),
	.rich-editor :global(img) {
		display: block;
		max-width: 100%;
		height: auto;
		border-radius: 8px;
		margin: 10px 0;
		border: 1px solid var(--line);
	}
	.rich-editor :global(a) {
		color: var(--accent);
		text-decoration: underline;
	}
	.rich-editor :global(ul),
	.rich-editor :global(ol) {
		margin: 6px 0;
		padding-left: 22px;
	}
	.email-preview-card {
		border-radius: var(--radius-sm);
		border: 1px solid var(--line-strong);
		background: var(--bg);
		color: var(--fg);
		overflow: hidden;
	}
	.preview-meta {
		padding: 12px 16px;
		background: var(--surface-2);
		border-bottom: 1px solid var(--line);
		font-size: 13px;
		line-height: 1.45;
		display: grid;
		gap: 2px;
	}
	.preview-muted {
		color: var(--muted);
	}
	.preview-subject {
		margin-top: 4px;
		font-size: 16px;
		font-weight: 700;
		color: var(--fg);
	}
	.preview-body {
		padding: 16px;
		font: 15px/1.55 var(--sans);
		overflow-wrap: anywhere;
	}
	.preview-body :global(img) {
		display: block;
		max-width: 100%;
		height: auto;
		border-radius: 8px;
		margin: 10px 0;
	}
	.preview-body :global(a) {
		color: var(--accent);
		text-decoration: underline;
	}
	.preview-body :global(ul),
	.preview-body :global(ol) {
		margin: 8px 0;
		padding-left: 22px;
	}
	.inline-strip {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.inline-thumb {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		max-width: 100%;
		padding: 4px 6px 4px 4px;
		border-radius: 10px;
		border: 1px solid var(--line-strong);
		background: var(--surface-2);
	}
	.inline-thumb img {
		width: 36px;
		height: 36px;
		object-fit: cover;
		border-radius: 6px;
		flex: none;
	}
	.inline-name {
		font-size: 12.5px;
		color: var(--fg);
		max-width: 180px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.send-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.split {
		display: inline-flex;
	}
	.split .btn:first-child {
		border-radius: 999px 0 0 999px;
	}
	.split .caret {
		padding: 0 10px;
		border-radius: 0 999px 999px 0;
		border-left: 1px solid rgb(0 0 0 / 0.25);
	}
	.later {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 10px;
		padding: 12px;
		border-radius: var(--radius-sm);
		background: var(--surface-2);
	}
	.later .field {
		flex: 1 1 220px;
	}
	@media (max-width: 520px) {
		.quick-groups {
			padding-left: 0;
		}
	}
</style>
