<script lang="ts">
	import { mailFrame } from '$lib/actions.js';
	import Empty from '$lib/components/Empty.svelte';
	import { avatarHue, fullDate } from '$lib/inbox';
	import { initials } from '$lib/ui';
	import type { PageData } from './$types';

	// One email from the Sent folder in the reading pane, laid out like a conversation's.
	let { data }: { data: PageData } = $props();
	const r = $derived(data.email);
	// The arrows step through the Sent list beside it: left is newer, right is older.
	const at = $derived(data.sent.findIndex((x) => x.id === r.id));
	const newer = $derived(at > 0 ? data.sent[at - 1] : null);
	const older = $derived(at >= 0 && at < data.sent.length - 1 ? data.sent[at + 1] : null);
	const first = (to: string) => to.split(/[\s,]/)[0];
	const recipients = $derived(
		r.to
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean)
	);
	const sentHref = (item: { id: number; thread_id: number | null }) => {
		const params = new URLSearchParams();
		if (item.thread_id) {
			params.set('show', 'sent');
			params.set('sent', String(item.id));
			if (data.showAuto) params.set('auto', '1');
			if (data.q) params.set('q', data.q);
			return `/email/${item.thread_id}?${params}`;
		}
		if (data.showAuto) params.set('auto', '1');
		if (data.q) params.set('q', data.q);
		return `/email/sent/${item.id}${params.size ? `?${params}` : ''}`;
	};
</script>

{#snippet arrow(d: string)}
	<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path {d} /></svg>
{/snippet}

<div class="read card">
	<header class="read-head">
		<div class="tools">
			<a class="btn ghost back" href="/email?show=sent{data.showAuto ? '&auto=1' : ''}">Back</a>
			{#if data.threadId}
				<a class="btn primary" href="/email/{data.threadId}?reply=1#reply">Follow up in thread</a>
				<a class="btn ghost" href="/email/{data.threadId}">Open thread</a>
			{/if}
			<span class="steps">
				{#if newer}
					<a class="icon-btn" href={sentHref(newer)} title="Newer" aria-label="Newer">{@render arrow('m15 18-6-6 6-6')}</a>
				{:else}
					<span class="icon-btn off" aria-hidden="true">{@render arrow('m15 18-6-6 6-6')}</span>
				{/if}
				{#if older}
					<a class="icon-btn" href={sentHref(older)} title="Older" aria-label="Older">{@render arrow('m9 18 6-6-6-6')}</a>
				{:else}
					<span class="icon-btn off" aria-hidden="true">{@render arrow('m9 18 6-6-6-6')}</span>
				{/if}
			</span>
		</div>
		<h2 class="subject">{r.subject}</h2>
	</header>
	<div class="msg">
		<header class="msg-head">
			<span class="pic" style="--hue: {avatarHue(r.to)}" aria-hidden="true">{initials(first(r.to))}</span>
			<div class="msg-who">
				<strong>{data.address}</strong>
				{#if recipients.length > 4}
					<details class="bcc-fold muted small">
						<summary>To: {recipients.length} recipients</summary>
						<div class="bcc-all">{r.to}</div>
					</details>
				{:else}
					<div class="muted small">To: {r.to}</div>
				{/if}
				{#if r.kind !== 'inbox'}<div class="muted small">{r.kind}</div>{/if}
			</div>
			<div class="msg-side">
				{#if r.status !== 'sent'}<span class="pill mail-{r.status}">{r.status}</span>{/if}
				<time class="muted small">{fullDate(r.created_at, data.zone)}</time>
			</div>
		</header>
		{#if r.error}<p class="flash err small">{r.error}</p>{/if}
		{#if r.html}
			<!-- No scripts run inside; links open in a new tab. -->
			<iframe class="body-frame" title={r.subject} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcdoc={r.html} use:mailFrame={{ fold: false }}></iframe>
		{:else}
			<Empty>Sent before the hub kept copies of emails, so only the subject was saved.</Empty>
		{/if}
	</div>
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
	.msg {
		display: grid;
		gap: 12px;
		min-width: 0;
		padding: 14px 16px;
	}
	.msg-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 12px;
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
	.msg-who {
		flex: 1 1 220px;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.bcc-fold > summary {
		cursor: pointer;
		text-decoration: underline;
		text-decoration-color: var(--line-strong);
		text-underline-offset: 2px;
	}
	.bcc-all {
		margin-top: 6px;
		padding: 8px 10px;
		max-height: 200px;
		overflow-y: auto;
		overflow-x: hidden;
		border-radius: 8px;
		background: var(--surface-2);
		overflow-wrap: anywhere;
		line-height: 1.45;
	}
	.msg-side {
		display: grid;
		justify-items: end;
		gap: 4px;
		margin-left: auto;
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
</style>
