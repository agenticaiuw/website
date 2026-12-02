<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import type { MeetingRow } from '$lib/types';

	export type ChecklistItem = { id: number; title: string; done: number };
	export type MeetingDecision = { id: number; question: string; summary: string; kb_slug: string; kb_title: string; created_at: string };
	export type KbOption = { slug: string; title: string; area: string; editable: boolean };

	let {
		m,
		checklist,
		decisions,
		kbPages
	}: {
		m: MeetingRow;
		checklist: ChecklistItem[];
		decisions: MeetingDecision[];
		kbPages: KbOption[];
	} = $props();

	let busy = $state(false);
	let newTitle = $state('');

	// Inline editing state for checklist items
	let editCheckId = $state<number | null>(null);
	let editCheckDraft = $state('');

	// Inline editing / live-outcome state for decision items
	let editDecId = $state<number | null>(null);
	let editDecQuestion = $state('');
	let editDecSummary = $state('');
	let editDecSlug = $state('');
	let appendKb = $state(true);

	const mayAppend = (slug: string) => !!kbPages.find((p) => p.slug === slug)?.editable;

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

	function startCheckEdit(item: ChecklistItem) {
		editDecId = null;
		editCheckId = item.id;
		editCheckDraft = item.title;
	}

	function startDecEdit(d: MeetingDecision) {
		editCheckId = null;
		editDecId = d.id;
		editDecQuestion = d.question;
		editDecSummary = d.summary;
		editDecSlug = d.kb_slug;
	}
</script>

<ul class="ag-list" id="checklist">
	{#each checklist as item (item.id)}
		<li class="ag-row" class:is-done={!!item.done}>
			<form method="post" action="/meetings/{m.id}/checklist" onsubmit={(e) => post(e)} class="ag-inline">
				<input type="hidden" name="op" value="toggle" />
				<input type="hidden" name="item_id" value={item.id} />
				<button
					class="ag-circle"
					type="submit"
					disabled={busy}
					aria-label={item.done ? `Mark "${item.title}" not done` : `Check off "${item.title}"`}
				>
					{#if item.done}<span class="ag-dot"></span>{/if}
				</button>
			</form>

			{#if editCheckId === item.id}
				<form
					method="post"
					action="/meetings/{m.id}/checklist"
					class="ag-edit-form"
					onsubmit={(e) => post(e, () => (editCheckId = null))}
				>
					<input type="hidden" name="op" value="edit" />
					<input type="hidden" name="item_id" value={item.id} />
					<!-- svelte-ignore a11y_autofocus -->
					<input
						class="ag-input"
						name="title"
						maxlength={300}
						required
						autofocus
						bind:value={editCheckDraft}
						onkeydown={(e) => e.key === 'Escape' && (editCheckId = null)}
						onblur={(e) => {
							if (editCheckDraft.trim() && editCheckDraft.trim() !== item.title) e.currentTarget.form?.requestSubmit();
							else editCheckId = null;
						}}
					/>
				</form>
			{:else}
				<button type="button" class="ag-text" onclick={() => startCheckEdit(item)}>{item.title}</button>
			{/if}

			<form method="post" action="/meetings/{m.id}/checklist" onsubmit={(e) => post(e)} class="ag-inline ag-del">
				<input type="hidden" name="op" value="delete" />
				<input type="hidden" name="item_id" value={item.id} />
				<button class="icon-btn small" type="submit" disabled={busy} aria-label="Remove {item.title}" title="Remove">×</button>
			</form>
		</li>
	{/each}

	{#each decisions as d (d.id)}
		{@const done = !!d.summary}
		<li class="ag-row" class:is-done={done} id="decision-{d.id}">
			<button
				type="button"
				class="ag-circle"
				class:is-decided={done}
				onclick={() => startDecEdit(d)}
				aria-label={done ? `Edit outcome for "${d.question || d.summary}"` : `Record outcome for "${d.question}"`}
			>
				{#if done}<span class="ag-dot"></span>{/if}
			</button>

			{#if editDecId === d.id}
				<form
					method="post"
					action="/meetings/{m.id}/decisions"
					class="ag-dec-form"
					onsubmit={(e) => post(e, () => (editDecId = null))}
				>
					<input type="hidden" name="op" value="edit" />
					<input type="hidden" name="decision_id" value={d.id} />
					{#if d.question}
						<input
							class="ag-input"
							name="question"
							maxlength={2000}
							required
							bind:value={editDecQuestion}
							placeholder="Agenda item"
							aria-label="Agenda item"
							onkeydown={(e) => e.key === 'Escape' && (editDecId = null)}
						/>
					{/if}
					<!-- svelte-ignore a11y_autofocus -->
					<input
						class="ag-input ag-during-input"
						name="summary"
						maxlength={2000}
						required={!d.question}
						autofocus
						bind:value={editDecSummary}
						placeholder="Outcome / decided during meeting…"
						aria-label="Outcome recorded during meeting"
						onkeydown={(e) => e.key === 'Escape' && (editDecId = null)}
					/>
					<div class="ag-meta-row">
						<select name="kb_slug" class="ag-select" bind:value={editDecSlug} aria-label="Knowledge base page">
							<option value="">Link to Knowledge base…</option>
							{#each kbPages as p (p.slug)}
								<option value={p.slug}>{p.area ? `${p.area} · ` : ''}{p.title}</option>
							{/each}
						</select>
						{#if !done && editDecSummary.trim() && mayAppend(editDecSlug)}
							<label class="check small ag-append">
								<input type="checkbox" name="append_kb" value="1" bind:checked={appendKb} />
								Append to page
							</label>
						{/if}
						<button class="btn small primary" type="submit" disabled={busy}>Save</button>
						<button class="btn small ghost" type="button" onclick={() => (editDecId = null)}>Cancel</button>
					</div>
				</form>
			{:else}
				<div class="ag-item-body">
					{#if d.question}
						<button type="button" class="ag-text" onclick={() => startDecEdit(d)}>{d.question}</button>
					{/if}
					{#if d.summary}
						<div class="ag-during-outcome">
							<button type="button" class="ag-during-text" onclick={() => startDecEdit(d)}>{d.summary}</button>
							{#if d.kb_slug}
								<a class="pill ag-kb" href="/handbook/{d.kb_slug}">{d.kb_title || d.kb_slug} ↗</a>
							{/if}
						</div>
					{:else if d.kb_slug}
						<a class="pill ag-kb" href="/handbook/{d.kb_slug}">{d.kb_title || d.kb_slug} ↗</a>
					{/if}
				</div>
			{/if}

			<form method="post" action="/meetings/{m.id}/decisions" onsubmit={(e) => post(e)} class="ag-inline ag-del">
				<input type="hidden" name="op" value="delete" />
				<input type="hidden" name="decision_id" value={d.id} />
				<button class="icon-btn small" type="submit" disabled={busy} aria-label="Remove item" title="Remove">×</button>
			</form>
		</li>
	{/each}

	<li class="ag-row ag-add">
		<span class="ag-plus" aria-hidden="true">+</span>
		<form
			method="post"
			action="/meetings/{m.id}/checklist"
			class="ag-edit-form"
			onsubmit={(e) => post(e, () => (newTitle = ''))}
		>
			<input type="hidden" name="op" value="add" />
			<input
				class="ag-input"
				name="title"
				maxlength={300}
				required
				bind:value={newTitle}
				placeholder="Add agenda item…"
				aria-label="Add agenda item"
			/>
		</form>
	</li>
</ul>

<style>
	.ag-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.ag-row {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		padding: 9px 2px;
		border-bottom: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
	}
	.ag-row:last-child {
		border-bottom: 0;
	}
	.ag-inline {
		display: flex;
		align-items: center;
		margin: 0;
	}
	.ag-circle {
		width: 20px;
		height: 20px;
		margin-top: 2px;
		border-radius: 999px;
		border: 1.5px solid var(--muted);
		background: transparent;
		padding: 0;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		transition: border-color 0.14s ease, background-color 0.14s ease;
	}
	.ag-circle:hover {
		border-color: var(--accent);
	}
	.is-done .ag-circle {
		border-color: var(--accent);
	}
	.ag-dot {
		width: 11px;
		height: 11px;
		border-radius: 999px;
		background: var(--accent);
	}
	.ag-item-body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
	}
	.ag-text {
		flex: 1;
		width: 100%;
		min-width: 0;
		text-align: left;
		background: transparent;
		border: 0;
		padding: 1px 0;
		color: var(--ink);
		font: inherit;
		line-height: 1.45;
		cursor: text;
		word-break: break-word;
	}
	.is-done .ag-text {
		text-decoration: line-through;
		color: var(--muted);
	}
	/* Distinct live/during-meeting style for outcomes recorded during the meeting. */
	.ag-during-outcome {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 10px;
		width: 100%;
		padding: 6px 10px;
		border-radius: 8px;
		border-left: 3px solid var(--accent);
		background: color-mix(in srgb, var(--accent) 10%, var(--bg));
	}
	.ag-during-text {
		flex: 1 1 200px;
		text-align: left;
		background: transparent;
		border: 0;
		padding: 0;
		color: var(--fg);
		font: 500 0.92rem/1.45 var(--sans);
		cursor: text;
		word-break: break-word;
	}
	.ag-during-input {
		padding: 6px 10px !important;
		border-radius: 8px !important;
		border-left: 3px solid var(--accent) !important;
		background: color-mix(in srgb, var(--accent) 10%, var(--bg)) !important;
	}
	.ag-kb {
		text-decoration: none;
		font-size: 0.78rem;
		flex-shrink: 0;
	}
	.ag-kb:hover {
		text-decoration: underline;
	}
	.ag-edit-form,
	.ag-dec-form {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 0;
	}
	.ag-input {
		width: 100%;
		background: transparent;
		border: 0;
		border-radius: 0;
		padding: 1px 0;
		color: var(--ink);
		font: inherit;
		line-height: 1.45;
		outline: none;
		box-shadow: none;
	}
	.ag-input::placeholder {
		color: var(--muted);
	}
	.ag-meta-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.ag-select {
		max-width: 100%;
		flex: 1 1 180px;
		min-width: 0;
		padding: 5px 10px;
		font-size: 0.85rem;
	}
	.ag-append {
		margin: 0;
		white-space: nowrap;
	}
	.ag-del {
		opacity: 0;
		transition: opacity 0.12s ease;
	}
	.ag-row:hover .ag-del,
	.ag-row:focus-within .ag-del {
		opacity: 1;
	}
	.ag-plus {
		width: 20px;
		height: 22px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--muted);
		font-size: 1.1rem;
		line-height: 1;
		flex-shrink: 0;
	}
	.ag-add {
		padding-bottom: 2px;
	}
	@media (hover: none) {
		.ag-del {
			opacity: 1;
		}
	}
</style>
