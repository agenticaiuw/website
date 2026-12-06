<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { mailFrame } from '$lib/actions.js';
	import { addDays, todayIn } from '$lib/dates';
	import { avatarHue, fullDate, listDate } from '$lib/inbox';
	import { initials } from '$lib/ui';
	import type { PageData } from './$types';

	// One conversation in the reading pane, shown like Outlook: older emails as one line until clicked,
	// the newest open, Reply / Reply all / Forward on each, and the reply written under them.
	let { data }: { data: PageData } = $props();
	const t = $derived(data.thread);
	const msgs = $derived(data.messages);
	type Msg = (typeof data.messages)[number];

	const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
	const line = (s: string) => s.replace(/\s+/g, ' ').trim();
	const bccList = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
	const nameOf = (m: Msg) => (m.direction === 'out' ? (m.sender ?? 'Someone') : m.from_name || m.from_email);

	let opened = $state<Record<number, boolean>>({});
	const isOpen = (m: Msg, i: number) => opened[m.id] ?? (i === 0 || i === msgs.length - 1 || !!m.error);

	// The arrows step through the list beside it (Open, Done, or Sent): left is newer, right is older.
	const sentItemHref = (r: { id: number; thread_id: number | null }) => {
		const params = new URLSearchParams();
		if (r.thread_id) {
			params.set('show', 'sent');
			params.set('sent', String(r.id));
			if (data.showAuto) params.set('auto', '1');
			if (data.q) params.set('q', data.q);
			return `/email/${r.thread_id}?${params}`;
		}
		if (data.showAuto) params.set('auto', '1');
		if (data.q) params.set('q', data.q);
		return `/email/sent/${r.id}${params.size ? `?${params}` : ''}`;
	};
	const threadItemHref = (id: number) => (data.q ? `/email/${id}?q=${encodeURIComponent(data.q)}` : `/email/${id}`);
	const sentAt = $derived.by(() => {
		if (data.show !== 'sent') return -1;
		const sid = page.url.searchParams.get('sent');
		if (sid && /^[0-9]+$/.test(sid)) {
			const exact = data.sent.findIndex((x) => x.id === Number(sid));
			if (exact >= 0) return exact;
		}
		return data.sent.findIndex((x) => x.thread_id === t.id);
	});
	const at = $derived(data.threads.findIndex((x) => x.id === t.id));
	const newerHref = $derived(
		data.show === 'sent'
			? sentAt > 0
				? sentItemHref(data.sent[sentAt - 1])
				: null
			: at > 0
				? threadItemHref(data.threads[at - 1].id)
				: null
	);
	const olderHref = $derived(
		data.show === 'sent'
			? sentAt >= 0 && sentAt < data.sent.length - 1
				? sentItemHref(data.sent[sentAt + 1])
				: null
			: at >= 0 && at < data.threads.length - 1
				? threadItemHref(data.threads[at + 1].id)
				: null
	);
	const backHref = $derived.by(() => {
		const params = new URLSearchParams();
		if (data.show === 'sent') {
			params.set('show', 'sent');
			if (data.showAuto) params.set('auto', '1');
		} else if (t.status === 'done') {
			params.set('show', 'done');
		}
		if (data.q) params.set('q', data.q);
		return `/email${params.size ? `?${params}` : ''}`;
	});
	const actionSuffix = $derived(data.show === 'sent' ? `&show=sent${data.showAuto ? '&auto=1' : ''}` : '');

	type Mode = 'reply' | 'all' | 'forward';
	type InlineImg = { cid: string; file: File; previewUrl: string };
	let compose = $state<{ mode: Mode; of: number } | null>(null);
	let to = $state('');
	let cc = $state('');
	let bcc = $state('');
	let sameBccOf = $state<number | null>(null);
	let sameBccCount = $state(0);
	let showCc = $state(false);
	let showBcc = $state(false);
	let later = $state(false);
	let sending = $state(false);
	let bodyEmpty = $state(true);
	let bodyError = $state('');
	let draggingImg = $state(false);
	let inlineImages = $state<InlineImg[]>([]);
	let imgCounter = 0;
	let formEl = $state<HTMLFormElement>();
	let toEl = $state<HTMLInputElement>();
	let editorEl = $state<HTMLDivElement>();
	let imgInputEl = $state<HTMLInputElement>();
	const of = $derived(compose ? msgs.find((m) => m.id === compose!.of) : undefined);
	// Outlook's first Schedule send choice: tomorrow, 8 AM.
	const tomorrow = $derived(`${addDays(todayIn(data.zone), 1)}T08:00`);

	function resetInlineImages() {
		for (const img of inlineImages) URL.revokeObjectURL(img.previewUrl);
		inlineImages = [];
		bodyEmpty = true;
		bodyError = '';
	}

	onDestroy(resetInlineImages);

	onMount(() => {
		if (page.url.searchParams.get('reply') === '1' && msgs.length) {
			void start('all', msgs[msgs.length - 1]);
		}
	});

	async function start(mode: Mode, m: Msg) {
		resetInlineImages();
		compose = { mode, of: m.id };
		to = mode === 'forward' ? '' : m.reply.to;
		cc = mode === 'all' ? m.reply.cc : '';
		bcc = '';
		const origBcc = mode !== 'forward' && m.bcc_emails ? bccList(m.bcc_emails) : [];
		if (origBcc.length && (mode === 'all' || !to)) {
			sameBccOf = m.id;
			sameBccCount = origBcc.length;
		} else {
			sameBccOf = null;
			sameBccCount = 0;
		}
		showCc = !!cc;
		showBcc = !!sameBccOf;
		later = false;
		await tick();
		if (editorEl) editorEl.innerHTML = '';
		formEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
		(mode === 'forward' ? toEl : editorEl)?.focus({ preventScroll: true });
	}

	function syncEditorState() {
		if (!editorEl) return;
		const hasText = (editorEl.textContent ?? '').trim().length > 0;
		const liveCids = new Set(Array.from(editorEl.querySelectorAll('img[data-cid]')).map((el) => el.getAttribute('data-cid') ?? ''));
		bodyEmpty = !hasText && liveCids.size === 0;
		if (!bodyEmpty) bodyError = '';
		const removed = inlineImages.filter((img) => !liveCids.has(img.cid));
		if (removed.length) {
			for (const img of removed) URL.revokeObjectURL(img.previewUrl);
			inlineImages = inlineImages.filter((img) => liveCids.has(img.cid));
		}
	}

	function execFormat(cmd: string, value?: string) {
		if (!editorEl) return;
		editorEl.focus();
		document.execCommand(cmd, false, value);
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

	function promptLink() {
		if (!editorEl) return;
		editorEl.focus();
		const selectedText = window.getSelection()?.toString().trim() ?? '';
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

	async function insertImages(fileList: FileList | File[]) {
		const imgs = Array.from(fileList).filter((f) => f.type.startsWith('image/') && f.size > 0);
		if (!imgs.length || !editorEl) return;
		editorEl.focus();
		const added: InlineImg[] = [];
		for (const file of imgs) {
			imgCounter += 1;
			const cid = `img-${imgCounter}`;
			const previewUrl = URL.createObjectURL(file);
			added.push({ cid, file, previewUrl });
			const img = document.createElement('img');
			img.src = previewUrl;
			img.alt = file.name || `image-${imgCounter}.png`;
			img.setAttribute('data-cid', cid);
			img.className = 'inline-img';
			insertNodeAtCaret(img);
			insertNodeAtCaret(document.createElement('br'));
		}
		inlineImages = [...inlineImages, ...added];
		syncEditorState();
	}

	function removeInlineImage(cid: string) {
		const found = inlineImages.find((i) => i.cid === cid);
		if (found) URL.revokeObjectURL(found.previewUrl);
		inlineImages = inlineImages.filter((i) => i.cid !== cid);
		if (editorEl) {
			for (const el of editorEl.querySelectorAll(`img[data-cid="${CSS.escape(cid)}"]`)) el.remove();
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
		const text = Array.from(clone.childNodes).map(toText).join('').replace(/\n{3,}/g, '\n\n').trim();
		return { html, text, activeCids };
	}

	// The page stays put while it sends, so a reply that didn't go keeps its words.
	const submit: SubmitFunction = ({ formData, cancel }) => {
		syncEditorState();
		const { html, text, activeCids } = serializeEditor();
		if (compose?.mode !== 'forward' && !text && activeCids.size === 0) {
			bodyError = 'Write a reply or insert an image before sending.';
			editorEl?.focus();
			cancel();
			return;
		}
		formData.set('text', text);
		formData.set('html', html);
		for (const img of inlineImages) {
			if (!activeCids.has(img.cid)) continue;
			formData.append('inline_image', img.file, img.file.name || `${img.cid}.png`);
			formData.append('inline_cid', img.cid);
		}
		sending = true;
		return async ({ result, update }) => {
			sending = false;
			if (result.type === 'redirect' && /[?&]ok=/.test(result.location)) {
				resetInlineImages();
				compose = null;
			}
			await update();
		};
	};

	const icons = {
		reply: ['M9 17 4 12 9 7', 'M20 18v-2a4 4 0 0 0-4-4H4'],
		all: ['M7 17 2 12 7 7', 'M12 17 7 12 12 7', 'M22 18v-2a4 4 0 0 0-4-4H7'],
		forward: ['M15 17 20 12 15 7', 'M4 18v-2a4 4 0 0 1 4-4h12'],
		left: ['m15 18-6-6 6-6'],
		right: ['m9 18 6-6-6-6'],
		down: ['m6 9 6 6 6-6'],
		file: ['M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z', 'M14 2v6h6']
	};
</script>

{#snippet icon(paths: string[], px = 18)}
	<svg viewBox="0 0 24 24" width={px} height={px} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		{#each paths as d}<path {d} />{/each}
	</svg>
{/snippet}

{#snippet pic(name: string)}
	<span class="pic" style="--hue: {avatarHue(name)}" aria-hidden="true">{initials(name)}</span>
{/snippet}

{#snippet addrLine(label: string, raw: string)}
	{@const addrs = bccList(raw)}
	{#if addrs.length > 4}
		<details class="bcc-fold muted small">
			<summary>{label}: {addrs.length} recipients</summary>
			<div class="bcc-all">{raw}</div>
		</details>
	{:else}
		<div class="muted small">{label}: {raw || '—'}</div>
	{/if}
{/snippet}

<div class="read card">
	<header class="read-head">
		<div class="tools">
			<a class="btn ghost back" href={backHref}>Back</a>
			{#if t.status === 'open'}
				<form method="post" action="?/done{actionSuffix}"><button class="btn">Done</button></form>
				<form method="post" action="?/unread"><button class="btn ghost">Mark unread</button></form>
			{:else}
				<form method="post" action="?/reopen{actionSuffix}"><button class="btn">Reopen</button></form>
			{/if}
			<span class="steps">
				{#if newerHref}
					<a class="icon-btn" href={newerHref} title="Newer" aria-label="Newer">{@render icon(icons.left)}</a>
				{:else}
					<span class="icon-btn off" aria-hidden="true">{@render icon(icons.left)}</span>
				{/if}
				{#if olderHref}
					<a class="icon-btn" href={olderHref} title="Older" aria-label="Older">{@render icon(icons.right)}</a>
				{:else}
					<span class="icon-btn off" aria-hidden="true">{@render icon(icons.right)}</span>
				{/if}
			</span>
		</div>
		<h2 class="subject">{t.subject}</h2>
	</header>

	<ol class="messages">
		{#each msgs as m, i (m.id)}
			<li class="msg" class:out={m.direction === 'out'} id={i === msgs.length - 1 ? 'end' : undefined}>
				{#if !isOpen(m, i)}
					<button type="button" class="folded" onclick={() => (opened[m.id] = true)}>
						{@render pic(nameOf(m))}
						<strong class="name">{nameOf(m)}</strong>
						<time class="when">{listDate(m.created_at, data.zone)}</time>
						<span class="snip">{line(m.text) || '(no text)'}</span>
					</button>
				{:else}
					<header class="msg-head">
						{@render pic(nameOf(m))}
						<div class="msg-who">
							{#if m.direction === 'out'}
								<strong>{nameOf(m)}</strong> <span class="muted small">{m.forward ? 'forwarded' : i === 0 && !m.in_reply_to ? 'sent' : 'replied'} from {m.from_email}</span>
							{:else}
								<strong>{nameOf(m)}</strong>
								{#if m.from_name}<span class="muted small">&lt;{m.from_email}&gt;</span>{/if}
							{/if}
							{#if m.to_emails || !m.bcc_emails}{@render addrLine('To', m.to_emails)}{/if}
							{#if m.cc_emails}{@render addrLine('Cc', m.cc_emails)}{/if}
							{#if m.bcc_emails}{@render addrLine('Bcc', m.bcc_emails)}{/if}
						</div>
						<div class="msg-side">
							<div class="acts">
								<button type="button" class="icon-btn" title="Reply" aria-label="Reply" onclick={() => start('reply', m)}>{@render icon(icons.reply)}</button>
								<button type="button" class="icon-btn" title="Reply all" aria-label="Reply all" onclick={() => start('all', m)}>{@render icon(icons.all)}</button>
								<button type="button" class="icon-btn" title="Forward" aria-label="Forward" onclick={() => start('forward', m)}>{@render icon(icons.forward)}</button>
							</div>
							<time class="muted small">{fullDate(m.created_at, data.zone)}</time>
						</div>
					</header>
					{#if m.error}<p class="flash err small">Not sent: {m.error}</p>{/if}
					{#if m.files.length}
						<ul class="files">
							{#each m.files as f (f.id)}
								<li>
									<a href="/email/file/{f.id}" download={f.name}>
										{@render icon(icons.file, 20)}
										<span class="file-name">{f.name}</span>
										<span class="muted small">{size(f.size)}</span>
									</a>
								</li>
							{/each}
						</ul>
					{/if}
					{#if m.frame}
						<!-- No scripts run inside; links open in a new tab. -->
						<iframe
							class="body-frame"
							title="Email from {m.from_email}"
							sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
							srcdoc={m.frame}
							use:mailFrame={{ fold: !m.forward }}
						></iframe>
					{:else}
						<div class="body-text">{m.text || '(no text)'}</div>
						{#if m.quote}
							<details class="quote">
								<summary title="Show quoted text">•••</summary>
								<div class="body-text muted">{m.quote}</div>
							</details>
						{/if}
					{/if}
					{#if !compose && i === msgs.length - 1}
						<div class="msg-reply-bar">
							<button type="button" class="btn" onclick={() => start('reply', m)}>{@render icon(icons.reply, 16)} Reply</button>
							<button type="button" class="btn" onclick={() => start('all', m)}>{@render icon(icons.all, 16)} Reply all</button>
							<button type="button" class="btn" onclick={() => start('forward', m)}>{@render icon(icons.forward, 16)} Forward</button>
						</div>
					{/if}
				{/if}
			</li>
		{/each}
		{#each data.scheduled as s (s.id)}
			<li class="msg out waiting">
				<header class="msg-head">
					{@render pic(s.sender ?? 'Someone')}
					<div class="msg-who">
						<strong>{s.sender ?? 'Someone'}</strong> <span class="muted small">Scheduled for {fullDate(s.send_at, data.zone)}</span>
						{#if s.to_emails || !s.bcc_emails}{@render addrLine('To', s.to_emails)}{/if}
						{#if s.cc_emails}{@render addrLine('Cc', s.cc_emails)}{/if}
						{#if s.bcc_emails}{@render addrLine('Bcc', s.bcc_emails)}{/if}
					</div>
					<form method="post" action="?/cancel{actionSuffix}" class="msg-side">
						<input type="hidden" name="scheduled" value={s.id} />
						<button class="btn ghost">Cancel</button>
					</form>
				</header>
				<div class="body-text">{s.text || '(no text)'}</div>
				{#if s.files.length}
					<ul class="files">
						{#each s.files as f, j (j)}
							<li><span class="file">{@render icon(icons.file, 20)}<span class="file-name">{f.name}</span><span class="muted small">{size(f.size)}</span></span></li>
						{/each}
					</ul>
				{/if}
			</li>
		{/each}
	</ol>

	{#if compose}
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
		<form class="compose" id="reply" bind:this={formEl} method="post" action="?/send{actionSuffix}" enctype="multipart/form-data" use:enhance={submit}>
			<input type="hidden" name="mode" value={compose.mode === 'forward' ? 'forward' : 'reply'} />
			<input type="hidden" name="of" value={compose.of} />
			<p class="muted small compose-from">{compose.mode === 'forward' ? 'Forward' : 'Reply'} from {data.from}</p>
			<div class="addr">
				<label for="compose-to">To</label>
				<input
					id="compose-to"
					name="to"
					bind:this={toEl}
					bind:value={to}
					required={!bcc.trim() && !sameBccOf}
					placeholder={sameBccOf ? 'Optional (replying via private Bcc)' : ''}
					autocomplete="off"
				/>
				<span class="toggles">
					{#if !showCc}<button type="button" class="link-btn" onclick={() => (showCc = true)}>Cc</button>{/if}
					{#if !showBcc && !sameBccOf}<button type="button" class="link-btn" onclick={() => (showBcc = true)}>Bcc</button>{/if}
				</span>
			</div>
			{#if showCc}
				<div class="addr">
					<label for="compose-cc">Cc</label>
					<input id="compose-cc" name="cc" bind:value={cc} autocomplete="off" />
				</div>
			{/if}
			{#if showBcc || sameBccOf}
				<div class="addr bcc-row">
					<label for="compose-bcc">Bcc</label>
					<div class="bcc-box">
						{#if sameBccOf}
							<input type="hidden" name="same_bcc_of" value={sameBccOf} />
							<span class="member-chip">
								Same Bcc recipients ({sameBccCount})
								<button type="button" class="chip-x" aria-label="Remove Bcc recipients" onclick={() => { sameBccOf = null; sameBccCount = 0; }}>×</button>
							</span>
						{/if}
						<input id="compose-bcc" name="bcc" bind:value={bcc} autocomplete="off" placeholder={sameBccOf ? 'Add more Bcc…' : ''} />
					</div>
				</div>
			{/if}
			<div class="body-tools">
				<button type="button" class="btn small ghost fmt-btn" title="Bold (⌘B)" onmousedown={(e) => e.preventDefault()} onclick={() => execFormat('bold')}><strong>B</strong></button>
				<button type="button" class="btn small ghost fmt-btn" title="Italic (⌘I)" onmousedown={(e) => e.preventDefault()} onclick={() => execFormat('italic')}><em>I</em></button>
				<button type="button" class="btn small ghost fmt-btn" title="Underline (⌘U)" onmousedown={(e) => e.preventDefault()} onclick={() => execFormat('underline')}><u>U</u></button>
				<button type="button" class="btn small ghost" title="Bullet list" onmousedown={(e) => e.preventDefault()} onclick={() => execFormat('insertUnorderedList')}>• List</button>
				<button type="button" class="btn small ghost" title="Insert link (⌘K)" onmousedown={(e) => e.preventDefault()} onclick={promptLink}>Link</button>
				<button type="button" class="btn small ghost" onclick={() => imgInputEl?.click()}>+ Image</button>
			</div>
			<div
				class="rich-editor"
				class:is-empty={bodyEmpty}
				class:drag-over={draggingImg}
				contenteditable="true"
				role="textbox"
				tabindex="0"
				aria-multiline="true"
				aria-label="Message"
				data-placeholder="Write your reply… (⌘B bold, paste or drag images)"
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
			{#if bodyError}<p class="bad small" style="margin: 0;">{bodyError}</p>{/if}
			{#if inlineImages.length > 0}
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
			{#if compose.mode === 'forward' && of?.files.length}
				<ul class="files">
					{#each of.files as f (f.id)}
						<li><span class="file">{@render icon(icons.file, 20)}<span class="file-name">{f.name}</span><span class="muted small">{size(f.size)}</span></span></li>
					{/each}
				</ul>
			{/if}
			<label class="field">
				<span>Files <span class="muted small">(optional, under 18 MB together)</span></span>
				<input type="file" name="file" multiple />
			</label>
			{#if t.status === 'open'}
				<label class="check">
					<input type="checkbox" name="done" checked />
					<span>Mark done after sending</span>
				</label>
			{/if}
			<div class="send-row">
				<span class="split">
					<button class="btn primary" disabled={sending}>{sending ? 'Sending…' : 'Send'}</button>
					<button type="button" class="btn primary caret" title="Schedule send" aria-label="Schedule send" aria-expanded={later} onclick={() => (later = !later)}>{@render icon(icons.down, 16)}</button>
				</span>
				<button type="button" class="btn ghost" onclick={() => (compose = null)}>Discard</button>
			</div>
			{#if later}
				<div class="later">
					<label class="field">
						<span>Schedule send</span>
						<input type="datetime-local" name="send_at" value={tomorrow} />
					</label>
					<button class="btn" formaction="?/schedule{actionSuffix}" disabled={sending}>Schedule send</button>
				</div>
			{/if}
		</form>
	{/if}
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
		padding: 10px 16px 12px;
		background: var(--surface);
		border-bottom: 1px solid var(--line);
		border-radius: var(--radius) var(--radius) 0 0;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.tools form {
		display: contents;
	}
	.tools .btn {
		min-height: 32px;
		padding: 0 11px;
	}
	.steps {
		display: inline-flex;
		gap: 2px;
		margin-left: auto;
	}
	.icon-btn.off {
		opacity: 0.35;
		cursor: default;
	}
	.icon-btn.off:hover {
		background: transparent;
		color: var(--muted);
	}
	@container (min-width: 760px) {
		.back {
			display: none;
		}
	}
	.subject {
		margin: 10px 0 0;
		font: 600 19px/1.36 var(--display);
		overflow-wrap: anywhere;
	}
	.messages {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.msg {
		display: grid;
		gap: 12px;
		min-width: 0;
		padding: 14px 16px;
		border-bottom: 1px solid var(--line);
		scroll-margin-top: 90px;
	}
	.msg.out {
		background: var(--surface-2);
	}
	.msg.waiting {
		border-left: 3px solid var(--warn);
	}
	.pic {
		display: grid;
		place-items: center;
		flex: none;
		width: 36px;
		height: 36px;
		border-radius: 50%;
		background: oklch(0.46 0.09 var(--hue));
		color: #fff;
		font: 600 13px/1 var(--sans);
	}
	.folded {
		display: grid;
		grid-template-columns: 36px minmax(0, 1fr) auto;
		column-gap: 12px;
		align-items: center;
		width: 100%;
		margin: -4px 0;
		padding: 4px 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.folded .pic {
		grid-row: 1 / span 2;
	}
	.folded .name,
	.folded .snip {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.folded .when {
		font-size: 12.5px;
		color: var(--muted);
		white-space: nowrap;
	}
	.folded .snip {
		grid-column: 2 / -1;
		font-size: 13.5px;
		color: var(--muted);
	}
	.msg-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 12px;
	}
	.msg-who {
		flex: 1 1 220px;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.msg-who .small {
		margin-left: 2px;
	}
	.msg-side {
		display: grid;
		justify-items: end;
		gap: 2px;
		margin-left: auto;
	}
	.acts {
		display: flex;
		gap: 2px;
	}
	.files {
		list-style: none;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin: 0;
		padding: 0;
	}
	.files a,
	.files .file {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		column-gap: 8px;
		align-items: center;
		max-width: 260px;
		padding: 7px 12px 7px 9px;
		border: 1px solid var(--line-strong);
		border-radius: 8px;
		color: inherit;
		text-decoration: none;
	}
	.files a:hover {
		background: var(--surface-3);
	}
	.files :global(svg) {
		grid-row: 1 / span 2;
		color: var(--muted);
	}
	.file-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 13.5px;
	}
	.body-frame {
		display: block;
		width: 100%;
		min-height: 60px;
		border: 0;
		background: transparent;
		/* Shown once its colors are dark; the animation shows it anyway if that never happens. */
		visibility: hidden;
		animation: frame-show 0s 2s forwards;
	}
	@keyframes frame-show {
		to {
			visibility: visible;
		}
	}
	.body-text {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.quote > summary {
		display: inline-block;
		list-style: none;
		margin: 2px 0 8px;
		padding: 0 10px;
		border-radius: 6px;
		background: var(--surface-3);
		font: 700 12px/20px var(--sans);
		letter-spacing: 2px;
		cursor: pointer;
	}
	.quote > summary::-webkit-details-marker {
		display: none;
	}
	.quote > summary:hover {
		background: var(--line-strong);
	}
	.bcc-fold > summary {
		cursor: pointer;
		text-decoration: underline;
		text-decoration-color: var(--line-strong);
		text-underline-offset: 2px;
	}
	.bcc-all {
		margin-top: 4px;
		padding: 8px 10px;
		max-height: 200px;
		overflow-y: auto;
		overflow-x: hidden;
		border-radius: 8px;
		background: var(--surface-2);
		overflow-wrap: anywhere;
		line-height: 1.45;
	}
	.msg-reply-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding-top: 4px;
	}
	.msg-reply-bar .btn {
		min-height: 34px;
		padding: 0 13px;
		gap: 6px;
	}
	.compose {
		display: grid;
		gap: 10px;
		padding: 14px 16px 16px;
	}
	.compose-from {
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
		width: 32px;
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
	.rich-editor {
		position: relative;
		min-height: 180px;
		max-height: 55vh;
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
	.rich-editor:focus,
	.rich-editor.drag-over {
		outline: none;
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
	.check {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.check input {
		width: auto;
		min-height: 0;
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
</style>
