<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import type { MeetingRow } from '$lib/types';

	/** `question` is what is to be decided and `summary` what was decided. With no summary it is still open. */
	export type MeetingDecision = { id: number; question: string; summary: string; kb_slug: string; kb_title: string; created_at: string };
	export type KbOption = { slug: string; title: string; area: string; editable: boolean };

	let {
		m,
		decisions,
		kbPages,
		started
	}: {
		m: MeetingRow;
		decisions: MeetingDecision[];
		kbPages: KbOption[];
		/** Before the meeting the card is for writing down what to decide; once it starts, for deciding. */
		started: boolean;
	} = $props();

	const decidedCount = $derived(decisions.filter((d) => d.summary).length);
	const mayAppend = (slug: string) => !!kbPages.find((p) => p.slug === slug)?.editable;

	let editingId = $state<number | null>(null);
	let editFocus = $state<'question' | 'summary'>('summary');
	let editQuestion = $state('');
	let editSummary = $state('');
	let editSlug = $state('');

	// What's being typed under each open question, and the page picked for it.
	let drafts = $state<Record<number, string>>({});
	let draftSlugs = $state<Record<number, string>>({});

	let newQuestion = $state('');
	let newSummary = $state('');
	let newSlug = $state('');
	let appendKb = $state(true);
	let busy = $state(false);

	function startEdit(d: MeetingDecision, focus: 'question' | 'summary') {
		editingId = d.id;
		editFocus = focus;
		editQuestion = d.question;
		editSummary = d.summary;
		editSlug = d.kb_slug;
	}

	async function post(e: SubmitEvent, after?: () => void) {
		e.preventDefault();
		const form = e.currentTarget as HTMLFormElement;
		busy = true;
		try {
			const res = await fetch(form.action, {
				method: 'POST',
				body: new FormData(form),
				headers: { accept: 'application/json' }
			});
			if (res.ok) {
				after?.();
				await invalidateAll();
			}
		} finally {
			busy = false;
		}
	}
</script>

{#snippet pages(blank: string)}
	<option value="">{blank}</option>
	{#each kbPages as p (p.slug)}
		<option value={p.slug}>{p.area ? `${p.area} · ` : ''}{p.title}</option>
	{/each}
{/snippet}

{#snippet append()}
	<label class="check small dec-append">
		<input type="checkbox" name="append_kb" value="1" bind:checked={appendKb} />
		Append to page
	</label>
{/snippet}

{#snippet add()}
	<li class="rem-row rem-add">
		<span class="rem-plus" aria-hidden="true">+</span>
		<form
			method="post"
			action="/meetings/{m.id}/decisions"
			class="dec-edit-form"
			onsubmit={(e) =>
				post(e, () => {
					newQuestion = '';
					newSummary = '';
					newSlug = '';
				})}
		>
			<input type="hidden" name="op" value="add" />
			<input
				class="rem-input"
				name="question"
				maxlength={2000}
				required
				bind:value={newQuestion}
				placeholder="New decision…"
				aria-label="New decision"
			/>
			{#if newQuestion.trim() || newSummary.trim() || newSlug}
				<input class="rem-input dec-outcome" name="summary" maxlength={2000} bind:value={newSummary} placeholder="Decision" aria-label="Decision" />
				<div class="dec-meta-row">
					<select name="kb_slug" class="dec-select" bind:value={newSlug} aria-label="Knowledge base page">
						{@render pages('Link to Knowledge base page…')}
					</select>
					{#if newSummary.trim() && mayAppend(newSlug)}{@render append()}{/if}
					<button class="btn small primary" type="submit" disabled={busy}>Add</button>
				</div>
			{/if}
		</form>
	</li>
{/snippet}

<section class="rem-panel rem-decisions" id="decisions" aria-labelledby="decisions-title">
	<header class="rem-head">
		<div class="rem-title-row">
			<span class="rem-icon" aria-hidden="true">◆</span>
			<h3 class="rem-title" id="decisions-title">Decisions</h3>
		</div>
		{#if decisions.length}
			<span class="rem-count">{decidedCount}/{decisions.length}</span>
		{/if}
	</header>

	<ul class="rem-list">
		{#if !started}{@render add()}{/if}

		{#each decisions as d (d.id)}
			{@const open = !d.summary}
			<li class="rem-row" class:is-open={open}>
				<span class="dec-bullet" aria-hidden="true"></span>
				{#if editingId === d.id}
					<form
						method="post"
						action="/meetings/{m.id}/decisions"
						class="dec-edit-form"
						onsubmit={(e) => post(e, () => (editingId = null))}
					>
						<input type="hidden" name="op" value="edit" />
						<input type="hidden" name="decision_id" value={d.id} />
						{#if d.question}
							<!-- svelte-ignore a11y_autofocus -->
							<input
								class="rem-input"
								name="question"
								maxlength={2000}
								required
								autofocus={editFocus === 'question'}
								aria-labelledby="decisions-title"
								bind:value={editQuestion}
								onkeydown={(e) => e.key === 'Escape' && (editingId = null)}
							/>
						{/if}
						<!-- svelte-ignore a11y_autofocus -->
						<input
							class="rem-input"
							class:dec-outcome={!!d.question}
							name="summary"
							maxlength={2000}
							required={!d.question}
							autofocus={editFocus === 'summary'}
							placeholder="Decision"
							aria-label="Decision"
							bind:value={editSummary}
							onkeydown={(e) => e.key === 'Escape' && (editingId = null)}
						/>
						<div class="dec-meta-row">
							<select name="kb_slug" class="dec-select" bind:value={editSlug} aria-label="Knowledge base page">
								{@render pages('Link to Knowledge base…')}
							</select>
							{#if open && editSummary.trim() && mayAppend(editSlug)}{@render append()}{/if}
							<button class="btn small primary" type="submit" disabled={busy}>Save</button>
							<button class="btn small ghost" type="button" onclick={() => (editingId = null)}>Cancel</button>
						</div>
					</form>
				{:else}
					<div class="dec-body">
						{#if d.question}
							<button type="button" class="rem-text" class:dec-question={!open} onclick={() => startEdit(d, 'question')}>{d.question}</button>
						{/if}
						{#if !open}
							<button type="button" class="rem-text" onclick={() => startEdit(d, 'summary')}>{d.summary}</button>
						{/if}
						{#if d.kb_slug}
							<a class="pill dec-kb" href="/handbook/{d.kb_slug}">{d.kb_title || d.kb_slug} ↗</a>
						{/if}
					</div>
				{/if}

				{#if editingId !== d.id}
					<form method="post" action="/meetings/{m.id}/decisions" onsubmit={(e) => post(e)} class="rem-inline rem-del">
						<input type="hidden" name="op" value="delete" />
						<input type="hidden" name="decision_id" value={d.id} />
						<button class="icon-btn small" type="submit" disabled={busy} aria-label="Remove decision" title="Remove">×</button>
					</form>
					{#if open && started}
						{@const slug = draftSlugs[d.id] ?? d.kb_slug}
						<!-- Its own line under the question, the full width of the row. -->
						<form
							method="post"
							action="/meetings/{m.id}/decisions"
							class="dec-edit-form dec-record"
							onsubmit={(e) =>
								post(e, () => {
									delete drafts[d.id];
									delete draftSlugs[d.id];
								})}
						>
							<input type="hidden" name="op" value="edit" />
							<input type="hidden" name="decision_id" value={d.id} />
							<input class="rem-input dec-outcome" name="summary" maxlength={2000} required bind:value={drafts[d.id]} placeholder="Decision" aria-label="Decision" />
							{#if drafts[d.id]?.trim()}
								<div class="dec-meta-row">
									<select
										name="kb_slug"
										class="dec-select"
										value={slug}
										onchange={(e) => (draftSlugs[d.id] = e.currentTarget.value)}
										aria-label="Knowledge base page"
									>
										{@render pages('Link to Knowledge base page…')}
									</select>
									{#if mayAppend(slug)}{@render append()}{/if}
									<button class="btn small primary" type="submit" disabled={busy}>Save</button>
								</div>
							{/if}
						</form>
					{/if}
				{/if}
			</li>
		{/each}

		{#if started}{@render add()}{/if}
	</ul>
</section>

<style>
	.rem-panel {
		background: color-mix(in srgb, var(--surface) 75%, var(--bg));
		border: 1px solid var(--line);
		border-left: 3px solid #eab308;
		border-radius: 14px;
		padding: 16px 18px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.rem-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding-bottom: 6px;
		border-bottom: 1px solid var(--line);
	}
	.rem-title-row {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.rem-icon {
		width: 22px;
		height: 22px;
		border-radius: 999px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.72rem;
		font-weight: 700;
		background: rgba(234, 179, 8, 0.16);
		color: #eab308;
	}
	.rem-title {
		margin: 0;
		font-size: 0.98rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}
	.rem-count {
		font-size: 0.8rem;
		font-variant-numeric: tabular-nums;
		color: var(--muted);
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--bg);
		border: 1px solid var(--line);
	}
	.rem-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.rem-row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 2px 11px;
		padding: 8px 2px;
		border-bottom: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
	}
	.rem-row:last-child {
		border-bottom: 0;
	}
	.dec-bullet {
		width: 8px;
		height: 8px;
		border-radius: 999px;
		background: #eab308;
		margin-top: 8px;
		flex-shrink: 0;
	}
	.is-open .dec-bullet {
		background: transparent;
		border: 1.5px solid #eab308;
	}
	.dec-body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 5px;
	}
	.rem-text {
		width: 100%;
		text-align: left;
		background: transparent;
		border: 0;
		padding: 2px 0;
		color: var(--ink);
		font: inherit;
		line-height: 1.45;
		cursor: text;
		word-break: break-word;
	}
	.dec-question {
		color: var(--muted);
		font-size: 0.86rem;
		padding-bottom: 0;
	}
	/* The blank a decision gets written on. */
	.rem-input.dec-outcome {
		min-height: 34px;
		border-bottom: 1px dashed var(--line-strong);
	}
	.rem-input.dec-outcome:focus {
		border-bottom-color: #eab308;
	}
	/* Under the question and as wide as the row, so the page picker has room on a phone. */
	.dec-edit-form.dec-record {
		flex: 0 0 100%;
		padding-left: 19px;
	}
	.dec-kb {
		text-decoration: none;
		font-size: 0.78rem;
	}
	.dec-kb:hover {
		text-decoration: underline;
	}
	.dec-edit-form {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 0;
	}
	.rem-input {
		width: 100%;
		background: transparent;
		border: 0;
		border-radius: 0;
		padding: 2px 0;
		color: var(--ink);
		font: inherit;
		line-height: 1.45;
		outline: none;
		box-shadow: none;
	}
	.rem-input::placeholder {
		color: var(--muted);
	}
	.dec-meta-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	/* Wide enough for its own label, with room kept for the arrow; a button that doesn't fit beside it wraps below. */
	.dec-select {
		max-width: 100%;
		flex: 1 1 232px;
		min-width: 0;
		padding: 5px 28px 5px 10px;
		font-size: 0.85rem;
	}
	@media (max-width: 380px) {
		.dec-select {
			padding: 5px 24px 5px 8px;
			font-size: 0.8rem;
		}
	}
	.dec-append {
		margin: 0;
		white-space: nowrap;
	}
	.rem-inline {
		display: flex;
		align-items: center;
		margin: 0;
	}
	.rem-del {
		opacity: 0;
		transition: opacity 0.12s ease;
	}
	.rem-row:hover .rem-del,
	.rem-row:focus-within .rem-del {
		opacity: 1;
	}
	.rem-plus {
		width: 16px;
		height: 22px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--muted);
		font-size: 1.1rem;
		line-height: 1;
		flex-shrink: 0;
	}
	.rem-add {
		padding-bottom: 2px;
	}
	.rem-add .rem-plus {
		margin-top: 9px;
	}
	@media (hover: none) {
		.rem-del {
			opacity: 1;
		}
	}
</style>
