<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { fileLimit } from '$lib/actions.js';
	import { addDays, todayIn } from '$lib/dates';
	import type { PageData } from './$types';

	// Compose a new email from the club's address in the Inbox reading pane, matching Thread.svelte.
	let { data }: { data: PageData } = $props();
	const init = () => ({ to: data.initialTo, subject: data.initialSubject });

	let to = $state(init().to);
	let cc = $state('');
	let bcc = $state('');
	let subject = $state(init().subject);
	let showCc = $state(false);
	let showBcc = $state(false);
	let later = $state(false);
	let sending = $state<false | 'send' | 'schedule'>(false);

	let toEl = $state<HTMLInputElement>();
	let ccEl = $state<HTMLInputElement>();
	let bccEl = $state<HTMLInputElement>();
	let subjectEl = $state<HTMLInputElement>();
	let textEl = $state<HTMLTextAreaElement>();

	const backHref = $derived(data.show === 'open' ? '/email' : `/email?show=${data.show}`);
	const actionSuffix = $derived(data.show === 'open' ? '' : `&show=${data.show}`);
	// Outlook's first Schedule send choice: tomorrow, 8 AM.
	const tomorrow = $derived(`${addDays(todayIn(data.zone), 1)}T08:00`);

	onMount(() => {
		if (!to) toEl?.focus({ preventScroll: true });
		else if (!subject) subjectEl?.focus({ preventScroll: true });
		else textEl?.focus({ preventScroll: true });
	});

	const NEWSLETTER_GROUP = 'agenticaiuw@g-groups.wisc.edu';
	const hasNewsletterGroup = $derived(to.toLowerCase().includes(NEWSLETTER_GROUP));

	async function addNewsletterGroup() {
		if (!hasNewsletterGroup) {
			to = to.trim() ? `${to.trim()}, ${NEWSLETTER_GROUP}` : NEWSLETTER_GROUP;
		}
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

	// Keeps the draft in place if validation or sending fails.
	const submit: SubmitFunction = ({ submitter }) => {
		sending = submitter?.getAttribute('formaction')?.includes('schedule') ? 'schedule' : 'send';
		return async ({ update }) => {
			sending = false;
			await update();
		};
	};
</script>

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
			<input id="compose-to" name="to" bind:this={toEl} bind:value={to} required={!bcc.trim()} autocomplete="off" placeholder="name@example.com" />
			<span class="toggles">
				<button type="button" class="link-btn" onclick={addNewsletterGroup} disabled={hasNewsletterGroup}>{hasNewsletterGroup ? 'Newsletter ✓' : '+ Newsletter group'}</button>
				{#if !showCc}<button type="button" class="link-btn" onclick={revealCc}>Cc</button>{/if}
				{#if !showBcc}<button type="button" class="link-btn" onclick={revealBcc}>Bcc</button>{/if}
			</span>
		</div>
		{#if showCc}
			<div class="addr">
				<label for="compose-cc">Cc</label>
				<input id="compose-cc" name="cc" bind:this={ccEl} bind:value={cc} autocomplete="off" />
			</div>
		{/if}
		{#if showBcc}
			<div class="addr">
				<label for="compose-bcc">Bcc</label>
				<input id="compose-bcc" name="bcc" bind:this={bccEl} bind:value={bcc} autocomplete="off" />
			</div>
		{/if}
		<div class="addr">
			<label for="compose-subject">Subject</label>
			<input id="compose-subject" name="subject" bind:this={subjectEl} bind:value={subject} required maxlength={500} autocomplete="off" />
		</div>
		<textarea name="text" rows="10" aria-label="Message" placeholder="Write your email…" bind:this={textEl} required></textarea>
		<label class="field">
			<span>Files <span class="muted small">(optional, under 18 MB together)</span></span>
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
