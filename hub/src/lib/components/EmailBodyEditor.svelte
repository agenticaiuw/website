<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { addDays, todayIn } from '$lib/dates';
	import WhenInput from './WhenInput.svelte';

	export type InlineImg = { cid: string; file: File; previewUrl: string; dataUrl?: string };

	let {
		placeholder = 'Write your message…', minHeight = 180, zone = 'America/Chicago', showPreview = false,
		previewMode = $bindable(false), previewHtml = $bindable(''), bodyError = $bindable(''), later = $bindable(false),
		sending = false, sendLabel = 'Send', scheduleLabel = 'Schedule send', scheduleAction = '?/schedule',
		discardHref = '', onDiscard, onChange, captureDataUrls = false
	}: {
		placeholder?: string; minHeight?: number; zone?: string; showPreview?: boolean;
		previewMode?: boolean; previewHtml?: string; bodyError?: string; later?: boolean;
		sending?: boolean; sendLabel?: string; scheduleLabel?: string; scheduleAction?: string;
		discardHref?: string; onDiscard?: () => void; onChange?: () => void; captureDataUrls?: boolean;
	} = $props();

	let editorEl = $state<HTMLDivElement>();
	let imgInputEl = $state<HTMLInputElement>();
	let bodyEmpty = $state(true);
	let draggingImg = $state(false);
	let inlineImages = $state<InlineImg[]>([]);
	let imgCounter = 0;
	let sendDate = $state('');
	let sendTime = $state('08:00');
	$effect(() => { if (!sendDate) sendDate = addDays(todayIn(zone), 1); });

	const fileToDataUrl = (file: File) =>
		new Promise<string>((res, rej) => {
			const r = new FileReader();
			r.onload = () => res(typeof r.result === 'string' ? r.result : '');
			r.onerror = () => rej(r.error);
			r.readAsDataURL(file);
		});

	export function reset() {
		inlineImages.forEach((img) => URL.revokeObjectURL(img.previewUrl));
		inlineImages = [];
		if (editorEl) editorEl.innerHTML = '';
		bodyEmpty = true;
		bodyError = '';
	}

	export const focus = () => editorEl?.focus({ preventScroll: true });

	export async function loadDraftHtml(html: string, savedImages: { cid: string; name: string; type: string; dataUrl: string }[] = []) {
		reset();
		const restored: InlineImg[] = [];
		const urlByCid = new Map<string, string>();
		for (const item of savedImages) {
			if (!item?.cid || !item?.dataUrl) continue;
			try {
				const blob = await (await fetch(item.dataUrl)).blob();
				const file = new File([blob], item.name || `${item.cid}.png`, { type: item.type || blob.type || 'image/png' });
				const previewUrl = URL.createObjectURL(file);
				restored.push({ cid: item.cid, file, previewUrl, dataUrl: item.dataUrl });
				urlByCid.set(item.cid, previewUrl);
				const num = Number(item.cid.replace(/^img-/, ''));
				if (Number.isFinite(num) && num > imgCounter) imgCounter = num;
			} catch {}
		}
		if (restored.length) inlineImages = restored;
		if (!editorEl || !html.trim()) return;
		editorEl.innerHTML = html;
		for (const img of editorEl.querySelectorAll('img')) {
			const src = img.getAttribute('src') ?? '';
			const cid = src.startsWith('cid:') ? src.slice(4) : '';
			const blobUrl = cid ? urlByCid.get(cid) : undefined;
			if (cid && blobUrl) (img.setAttribute('src', blobUrl), img.setAttribute('data-cid', cid), (img.className = 'inline-img'));
			else if (src.startsWith('cid:')) img.remove();
		}
		syncState();
	}

	function syncState() {
		if (!editorEl) return;
		const liveCids = new Set(Array.from(editorEl.querySelectorAll('img[data-cid]')).map((el) => el.getAttribute('data-cid') ?? ''));
		bodyEmpty = !(editorEl.textContent ?? '').trim() && liveCids.size === 0;
		if (!bodyEmpty) bodyError = '';
		const removed = inlineImages.filter((i) => !liveCids.has(i.cid));
		if (removed.length) {
			removed.forEach((i) => URL.revokeObjectURL(i.previewUrl));
			inlineImages = inlineImages.filter((i) => liveCids.has(i.cid));
		}
		onChange?.();
	}

	function insertNode(node: Node) {
		if (!editorEl) return;
		editorEl.focus();
		const sel = window.getSelection();
		if (sel && sel.rangeCount > 0 && editorEl.contains(sel.anchorNode)) {
			const r = sel.getRangeAt(0);
			r.deleteContents();
			r.insertNode(node);
			r.setStartAfter(node);
			r.collapse(true);
			sel.removeAllRanges();
			sel.addRange(r);
		} else editorEl.appendChild(node);
	}

	function fmt(cmd: string, val?: string) {
		if (!editorEl) return;
		previewMode = false;
		editorEl.focus();
		document.execCommand(cmd, false, val);
		syncState();
	}

	function promptLink() {
		if (!editorEl) return;
		previewMode = false;
		editorEl.focus();
		const url = window.prompt('Link URL (https://…)', 'https://')?.trim() ?? '';
		if (!/^https?:\/\/|^mailto:/i.test(url)) return;
		if (window.getSelection()?.toString().trim()) document.execCommand('createLink', false, url);
		else {
			const a = document.createElement('a');
			a.href = a.textContent = url;
			insertNode(a);
		}
		syncState();
	}

	async function insertImages(fileList: FileList | File[]) {
		const imgs = Array.from(fileList).filter((f) => f.type.startsWith('image/') && f.size > 0);
		if (!imgs.length || !editorEl) return;
		previewMode = false;
		await tick();
		editorEl.focus();
		const added: InlineImg[] = [];
		for (const file of imgs) {
			const cid = `img-${++imgCounter}`;
			const previewUrl = URL.createObjectURL(file);
			const dataUrl = captureDataUrls && file.size <= 3 * 1024 * 1024 ? await fileToDataUrl(file).catch(() => undefined) : undefined;
			added.push({ cid, file, previewUrl, dataUrl });
			const img = Object.assign(document.createElement('img'), { src: previewUrl, alt: file.name || `image-${imgCounter}.png`, className: 'inline-img' });
			img.setAttribute('data-cid', cid);
			insertNode(img);
			insertNode(document.createElement('br'));
		}
		inlineImages = [...inlineImages, ...added];
		syncState();
	}

	function removeImage(cid: string) {
		const found = inlineImages.find((i) => i.cid === cid);
		if (found) URL.revokeObjectURL(found.previewUrl);
		inlineImages = inlineImages.filter((i) => i.cid !== cid);
		if (editorEl) {
			editorEl.querySelectorAll(`img[data-cid="${CSS.escape(cid)}"]`).forEach((el) => el.remove());
			syncState();
		}
	}

	function toText(node: Node): string {
		if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
		if (node.nodeType !== Node.ELEMENT_NODE) return '';
		const el = node as HTMLElement, tag = el.tagName.toLowerCase();
		if (tag === 'br') return '\n';
		if (tag === 'img') {
			const src = el.getAttribute('src') ?? '';
			return src.startsWith('cid:') ? `\n![${el.getAttribute('alt') || 'image'}](${src})\n` : '';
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
		return tag === 'p' || tag === 'div' || /^h[1-4]$/.test(tag) ? `${inner}\n` : inner;
	}

	export function serialize() {
		syncState();
		if (!editorEl) return { html: '', text: '', activeCids: new Set<string>(), images: [] as InlineImg[] };
		const clone = editorEl.cloneNode(true) as HTMLDivElement;
		const activeCids = new Set<string>();
		for (const img of clone.querySelectorAll('img[data-cid]')) {
			const cid = img.getAttribute('data-cid') ?? '';
			if (!cid) { img.remove(); continue; }
			activeCids.add(cid);
			img.setAttribute('src', `cid:${cid}`);
			img.removeAttribute('data-cid');
			img.removeAttribute('class');
		}
		return {
			html: clone.innerHTML.trim(),
			text: Array.from(clone.childNodes).map(toText).join('').replace(/\n{3,}/g, '\n\n').trim(),
			activeCids,
			images: inlineImages.filter((i) => activeCids.has(i.cid))
		};
	}

	export function packFormData(fd: FormData, opts?: { allowEmpty?: boolean; emptyError?: string; fallbackText?: string }) {
		const res = serialize();
		if (!opts?.allowEmpty && !res.text && !res.activeCids.size) {
			bodyError = opts?.emptyError ?? 'Write a message or insert an image before sending.';
			previewMode = false;
			focus();
			return false;
		}
		fd.set('text', res.text || opts?.fallbackText || '');
		fd.set('html', res.html);
		for (const img of res.images) {
			fd.append('inline_image', img.file, img.file.name || `${img.cid}.png`);
			fd.append('inline_cid', img.cid);
		}
		return true;
	}

	onDestroy(() => inlineImages.forEach((i) => URL.revokeObjectURL(i.previewUrl)));
</script>

<input bind:this={imgInputEl} type="file" accept="image/*" multiple hidden onchange={(e) => { if (e.currentTarget.files?.length) void insertImages(e.currentTarget.files); e.currentTarget.value = ''; }} />

<div class="eb-tools">
	<button type="button" class="btn small ghost eb-fmt" title="Bold (⌘B)" onmousedown={(e) => e.preventDefault()} onclick={() => fmt('bold')}><strong>B</strong></button>
	<button type="button" class="btn small ghost eb-fmt" title="Italic (⌘I)" onmousedown={(e) => e.preventDefault()} onclick={() => fmt('italic')}><em>I</em></button>
	<button type="button" class="btn small ghost eb-fmt" title="Underline (⌘U)" onmousedown={(e) => e.preventDefault()} onclick={() => fmt('underline')}><u>U</u></button>
	<button type="button" class="btn small ghost" title="Bullet list" onmousedown={(e) => e.preventDefault()} onclick={() => fmt('insertUnorderedList')}>• List</button>
	<button type="button" class="btn small ghost" title="Link (⌘K)" onmousedown={(e) => e.preventDefault()} onclick={promptLink}>Link</button>
	<button type="button" class="btn small ghost" onclick={() => imgInputEl?.click()}>+ Image</button>
	{#if showPreview}
		<button type="button" class="btn small {previewMode ? 'primary' : 'ghost'}" style="margin-left:auto;" onclick={() => { if (!previewMode && editorEl) previewHtml = editorEl.innerHTML; previewMode = !previewMode; }}>
			{previewMode ? 'Edit' : 'Preview'}
		</button>
	{/if}
</div>

<div
	class="eb-editor"
	class:is-empty={bodyEmpty}
	class:drag-over={draggingImg}
	style="min-height:{minHeight}px;"
	hidden={previewMode}
	contenteditable="true"
	role="textbox"
	tabindex="0"
	aria-multiline="true"
	aria-label="Message"
	data-placeholder={placeholder}
	bind:this={editorEl}
	oninput={syncState}
	onkeydown={(e) => {
		if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
		const cmd: Record<string, () => void> = { b: () => fmt('bold'), i: () => fmt('italic'), u: () => fmt('underline'), k: promptLink };
		const fn = cmd[e.key.toLowerCase()];
		if (fn) (e.preventDefault(), fn());
	}}
	onpaste={(e) => {
		const imgs = Array.from(e.clipboardData?.items ?? []).filter((it) => it.kind === 'file' && it.type.startsWith('image/')).map((it) => it.getAsFile()).filter((f): f is File => !!f);
		if (imgs.length) return (e.preventDefault(), e.stopPropagation(), void insertImages(imgs));
		const plain = e.clipboardData?.getData('text/plain');
		if (plain !== undefined) (e.preventDefault(), e.stopPropagation(), document.execCommand('insertText', false, plain), syncState());
	}}
	ondragover={(e) => { if (Array.from(e.dataTransfer?.items ?? []).some((i) => i.type.startsWith('image/'))) (e.preventDefault(), (draggingImg = true)); }}
	ondragleave={() => (draggingImg = false)}
	ondrop={(e) => {
		draggingImg = false;
		const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'));
		if (files.length) (e.preventDefault(), e.stopPropagation(), void insertImages(files));
	}}
></div>

{#if bodyError}<p class="bad small" style="margin:0;">{bodyError}</p>{/if}

{#if inlineImages.length && !previewMode}
	<div class="eb-strip" aria-label="Inline images">
		{#each inlineImages as img (img.cid)}
			<div class="eb-thumb">
				<img src={img.previewUrl} alt={img.file.name} />
				<span class="eb-name" title={img.file.name}>{img.file.name}</span>
				<button type="button" class="eb-x" aria-label="Remove" onclick={() => removeImage(img.cid)}>×</button>
			</div>
		{/each}
	</div>
{/if}

<div class="eb-send">
	<span class="eb-split">
		<button class="btn primary" disabled={sending}>{sendLabel}</button>
		<button type="button" class="btn primary eb-caret" title="Schedule send" aria-label="Schedule send" aria-expanded={later} onclick={() => (later = !later)}>▾</button>
	</span>
	{#if discardHref}
		<a class="btn ghost" href={discardHref} onclick={onDiscard}>Discard</a>
	{:else if onDiscard}
		<button type="button" class="btn ghost" onclick={onDiscard}>Discard</button>
	{/if}
</div>

{#if later}
	<div class="eb-later">
		<input type="hidden" name="send_at" value={`${sendDate}T${sendTime || '08:00'}`} />
		<WhenInput kind="date" bind:value={sendDate} ariaLabel="Send date" />
		<WhenInput kind="time" bind:value={sendTime} ariaLabel="Send time" />
		<button class="btn" formaction={scheduleAction} disabled={sending}>{scheduleLabel}</button>
	</div>
{/if}

<style>
	.eb-tools, .eb-strip, .eb-send { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
	.eb-fmt { min-width: 30px; padding-inline: 8px; }
	.eb-editor { position: relative; max-height: 55vh; overflow-y: auto; padding: 12px 14px; border-radius: var(--radius-sm); border: 1px solid var(--line-strong); background: var(--bg); color: var(--fg); font: 15px/1.55 var(--sans); overflow-wrap: anywhere; }
	.eb-editor:focus, .eb-editor.drag-over { outline: none; border-color: var(--accent); box-shadow: var(--ring); }
	.eb-editor.is-empty::before { content: attr(data-placeholder); color: var(--faint); pointer-events: none; }
	.eb-editor :global(img) { display: block; max-width: 100%; height: auto; border-radius: 8px; margin: 10px 0; border: 1px solid var(--line); }
	.eb-editor :global(a) { color: var(--accent); text-decoration: underline; }
	.eb-editor :global(ul), .eb-editor :global(ol) { margin: 6px 0; padding-left: 22px; }
	.eb-thumb { display: inline-flex; align-items: center; gap: 8px; padding: 4px 6px 4px 4px; border-radius: 10px; border: 1px solid var(--line-strong); background: var(--surface-2); }
	.eb-thumb img { width: 36px; height: 36px; object-fit: cover; border-radius: 6px; }
	.eb-name { font-size: 12.5px; max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.eb-x { width: 20px; height: 20px; padding: 0; border: 0; border-radius: 999px; background: none; color: var(--muted); cursor: pointer; }
	.eb-split { display: inline-flex; }
	.eb-split .btn:first-child { border-radius: 999px 0 0 999px; }
	.eb-split .eb-caret { padding: 0 11px; border-radius: 0 999px 999px 0; border-left: 1px solid rgb(0 0 0 / 0.25); }
	.eb-later { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px; border-radius: var(--radius-sm); background: var(--surface-2); }
</style>
