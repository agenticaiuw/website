<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { fileLimit } from '$lib/actions.js';
	import { addDays, todayIn } from '$lib/dates';
	import type { PageData } from './$types';

	// Compose a new email from the club's address in the Inbox reading pane, matching Thread.svelte.
	let { data }: { data: PageData } = $props();
	const init = () => ({ to: data.initialTo, subject: data.initialSubject });

	type Audience = '' | 'members' | 'students';
	type InlineImg = { cid: string; file: File; previewUrl: string };

	let to = $state(init().to);
	let cc = $state('');
	let bcc = $state('');
	let audience = $state<Audience>('');
	let subject = $state(init().subject);
	let bodyText = $state('');
	let showCc = $state(false);
	let showBcc = $state(false);
	let later = $state(false);
	let sending = $state<false | 'send' | 'schedule'>(false);
	let inlineImages = $state<InlineImg[]>([]);
	let draggingImg = $state(false);
	let imgCounter = 0;

	let toEl = $state<HTMLInputElement>();
	let ccEl = $state<HTMLInputElement>();
	let bccEl = $state<HTMLInputElement>();
	let subjectEl = $state<HTMLInputElement>();
	let textEl = $state<HTMLTextAreaElement>();
	let imgInputEl = $state<HTMLInputElement>();

	const backHref = $derived(data.show === 'open' ? '/email' : `/email?show=${data.show}`);
	const actionSuffix = $derived(data.show === 'open' ? '' : `&show=${data.show}`);
	// Outlook's first Schedule send choice: tomorrow, 8 AM.
	const tomorrow = $derived(`${addDays(todayIn(data.zone), 1)}T08:00`);

	onMount(() => {
		if (!to) toEl?.focus({ preventScroll: true });
		else if (!subject) subjectEl?.focus({ preventScroll: true });
		else textEl?.focus({ preventScroll: true });
	});

	onDestroy(() => {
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
		else textEl?.focus();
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
		else textEl?.focus();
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

	async function insertImages(fileList: FileList | File[]) {
		const imgs = Array.from(fileList).filter((f) => f.type.startsWith('image/') && f.size > 0);
		if (!imgs.length) return;
		const tokens: string[] = [];
		const added: InlineImg[] = [];
		for (const file of imgs) {
			imgCounter += 1;
			const cid = `img-${imgCounter}`;
			const alt = file.name.replace(/[\[\]]/g, '') || `image-${imgCounter}.png`;
			added.push({ cid, file, previewUrl: URL.createObjectURL(file) });
			tokens.push(`![${alt}](cid:${cid})`);
		}
		inlineImages = [...inlineImages, ...added];
		const insert = tokens.join('\n');
		const el = textEl;
		if (el) {
			const start = el.selectionStart ?? bodyText.length;
			const end = el.selectionEnd ?? bodyText.length;
			const prefix = start > 0 && !bodyText.slice(0, start).endsWith('\n') ? '\n\n' : '';
			const suffix = end < bodyText.length && !bodyText.slice(end).startsWith('\n') ? '\n\n' : '\n';
			bodyText = `${bodyText.slice(0, start)}${prefix}${insert}${suffix}${bodyText.slice(end)}`;
			const cursor = start + prefix.length + insert.length + suffix.length;
			await tick();
			el.focus();
			el.setSelectionRange(cursor, cursor);
		} else {
			bodyText = bodyText ? `${bodyText}\n\n${insert}` : insert;
		}
	}

	function removeInlineImage(cid: string) {
		const found = inlineImages.find((i) => i.cid === cid);
		if (found) URL.revokeObjectURL(found.previewUrl);
		inlineImages = inlineImages.filter((i) => i.cid !== cid);
		const escaped = cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		bodyText = bodyText
			.replace(new RegExp(`\\n?!\\[[^\\]]*\\]\\(cid:${escaped}\\)\\n?`, 'g'), '\n')
			.replace(/\n{3,}/g, '\n\n')
			.trimStart();
	}

	function handlePaste(e: ClipboardEvent) {
		const items = Array.from(e.clipboardData?.items ?? []);
		const files = items
			.filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
			.map((it) => it.getAsFile())
			.filter((f): f is File => !!f);
		if (files.length) {
			e.preventDefault();
			void insertImages(files);
		}
	}

	function handleDrop(e: DragEvent) {
		draggingImg = false;
		const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'));
		if (files.length) {
			e.preventDefault();
			void insertImages(files);
		}
	}

	async function wrapSelection(marker: string) {
		const el = textEl;
		if (!el) return;
		const start = el.selectionStart ?? bodyText.length;
		const end = el.selectionEnd ?? bodyText.length;
		const selected = bodyText.slice(start, end);
		const mLen = marker.length;
		// Toggle off if already wrapped with the same marker.
		const wrappedInside = selected.length >= mLen * 2 && selected.startsWith(marker) && selected.endsWith(marker);
		const wrappedOutside =
			start >= mLen &&
			bodyText.slice(start - mLen, start) === marker &&
			bodyText.slice(end, end + mLen) === marker;
		if (wrappedOutside) {
			bodyText = `${bodyText.slice(0, start - mLen)}${selected}${bodyText.slice(end + mLen)}`;
			await tick();
			el.focus();
			el.setSelectionRange(start - mLen, end - mLen);
			return;
		}
		if (wrappedInside) {
			const inner = selected.slice(mLen, -mLen);
			bodyText = `${bodyText.slice(0, start)}${inner}${bodyText.slice(end)}`;
			await tick();
			el.focus();
			el.setSelectionRange(start, start + inner.length);
			return;
		}
		const replacement = `${marker}${selected}${marker}`;
		bodyText = `${bodyText.slice(0, start)}${replacement}${bodyText.slice(end)}`;
		await tick();
		el.focus();
		if (selected) el.setSelectionRange(start + mLen, end + mLen);
		else el.setSelectionRange(start + mLen, start + mLen);
	}

	async function insertLink() {
		const el = textEl;
		if (!el) return;
		const start = el.selectionStart ?? bodyText.length;
		const end = el.selectionEnd ?? bodyText.length;
		const selected = bodyText.slice(start, end) || 'link text';
		const url = 'https://';
		const replacement = `[${selected}](${url})`;
		bodyText = `${bodyText.slice(0, start)}${replacement}${bodyText.slice(end)}`;
		const urlStart = start + selected.length + 3;
		await tick();
		el.focus();
		el.setSelectionRange(urlStart, urlStart + url.length);
	}

	function handleBodyKeydown(e: KeyboardEvent) {
		if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
		const key = e.key.toLowerCase();
		if (key === 'b') {
			e.preventDefault();
			void wrapSelection('**');
		} else if (key === 'i') {
			e.preventDefault();
			void wrapSelection('*');
		} else if (key === 'k') {
			e.preventDefault();
			void insertLink();
		}
	}

	// Keeps the draft in place if validation or sending fails; appends pasted/inserted inline images.
	const submit: SubmitFunction = ({ formData, submitter }) => {
		for (const img of inlineImages) {
			formData.append('inline_image', img.file, img.file.name || `${img.cid}.png`);
			formData.append('inline_cid', img.cid);
		}
		sending = submitter?.getAttribute('formaction')?.includes('schedule') ? 'schedule' : 'send';
		return async ({ update }) => {
			sending = false;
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
			<button type="button" class="btn small ghost fmt-btn" title="Bold (⌘B)" onclick={() => wrapSelection('**')}><strong>B</strong></button>
			<button type="button" class="btn small ghost fmt-btn" title="Italic (⌘I)" onclick={() => wrapSelection('*')}><em>I</em></button>
			<button type="button" class="btn small ghost" title="Insert link (⌘K)" onclick={insertLink}>Link</button>
			<button type="button" class="btn small ghost" onclick={() => imgInputEl?.click()}>+ Image</button>
			<span class="muted small">⌘B bold · ⌘I italic · paste (⌘V) or drag images</span>
		</div>
		<textarea
			name="text"
			rows="10"
			aria-label="Message"
			placeholder="Write your email…"
			class:drag-over={draggingImg}
			bind:this={textEl}
			bind:value={bodyText}
			onkeydown={handleBodyKeydown}
			onpaste={handlePaste}
			ondragover={(e) => {
				if (Array.from(e.dataTransfer?.items ?? []).some((i) => i.type.startsWith('image/'))) {
					e.preventDefault();
					draggingImg = true;
				}
			}}
			ondragleave={() => (draggingImg = false)}
			ondrop={handleDrop}
			required
		></textarea>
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
			<a class="btn ghost" href={backHref}>Discard</a>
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
		gap: 6px 8px;
	}
	.fmt-btn {
		min-width: 30px;
		padding-inline: 8px;
	}
	textarea.drag-over {
		border-color: var(--accent);
		box-shadow: var(--ring);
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
