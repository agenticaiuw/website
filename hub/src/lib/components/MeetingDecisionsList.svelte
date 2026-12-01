<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import type { MeetingRow } from '$lib/types';

	export type MeetingDecision = { id: number; summary: string; kb_slug: string; kb_title: string; created_at: string };
	export type KbOption = { slug: string; title: string; area: string; editable: boolean };

	let {
		m,
		decisions,
		kbPages
	}: {
		m: MeetingRow;
		decisions: MeetingDecision[];
		kbPages: KbOption[];
	} = $props();

	let editingId = $state<number | null>(null);
	let editSummary = $state('');
	let editSlug = $state('');

	let newSummary = $state('');
	let newSlug = $state('');
	let appendKb = $state(true);
	let busy = $state(false);
	const newPage = $derived(kbPages.find((p) => p.slug === newSlug) ?? null);

	function startEdit(d: MeetingDecision) {
		editingId = d.id;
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

<section class="rem-panel rem-decisions" id="decisions" aria-labelledby="decisions-title">
	<header class="rem-head">
		<div class="rem-title-row">
			<span class="rem-icon" aria-hidden="true">◆</span>
			<h3 class="rem-title" id="decisions-title">Decisions</h3>
		</div>
		{#if decisions.length}
			<span class="rem-count">{decisions.length}</span>
		{/if}
	</header>

	<ul class="rem-list">
		{#each decisions as d (d.id)}
			<li class="rem-row">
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
						<!-- svelte-ignore a11y_autofocus -->
						<input
							class="rem-input"
							name="summary"
							maxlength={2000}
							required
							autofocus
							bind:value={editSummary}
							onkeydown={(e) => e.key === 'Escape' && (editingId = null)}
						/>
						<div class="dec-meta-row">
							<select name="kb_slug" class="dec-select" bind:value={editSlug} aria-label="Knowledge base page">
								<option value="">Link to Knowledge base…</option>
								{#each kbPages as p (p.slug)}
									<option value={p.slug}>{p.area ? `${p.area} · ` : ''}{p.title}</option>
								{/each}
							</select>
							<button class="btn small primary" type="submit" disabled={busy}>Save</button>
							<button class="btn small ghost" type="button" onclick={() => (editingId = null)}>Cancel</button>
						</div>
					</form>
				{:else}
					<div class="dec-body">
						<button type="button" class="rem-text" onclick={() => startEdit(d)}>{d.summary}</button>
						{#if d.kb_slug}
							<a class="pill dec-kb" href="/handbook/{d.kb_slug}">{d.kb_title || d.kb_slug} ↗</a>
						{/if}
					</div>
				{/if}

				<form method="post" action="/meetings/{m.id}/decisions" onsubmit={(e) => post(e)} class="rem-inline rem-del">
					<input type="hidden" name="op" value="delete" />
					<input type="hidden" name="decision_id" value={d.id} />
					<button class="icon-btn small" type="submit" disabled={busy} aria-label="Remove decision" title="Remove">×</button>
				</form>
			</li>
		{/each}

		<li class="rem-row rem-add">
			<span class="rem-plus" aria-hidden="true">+</span>
			<form
				method="post"
				action="/meetings/{m.id}/decisions"
				class="dec-edit-form"
				onsubmit={(e) => post(e, () => (newSummary = ''))}
			>
				<input type="hidden" name="op" value="add" />
				<input
					class="rem-input"
					name="summary"
					maxlength={2000}
					required
					bind:value={newSummary}
					placeholder="New decision…"
					aria-label="New decision"
				/>
				{#if newSummary.trim() || newSlug}
					<div class="dec-meta-row">
						<select name="kb_slug" class="dec-select" bind:value={newSlug} required aria-label="Knowledge base page">
							<option value="">Link to Knowledge base page…</option>
							{#each kbPages as p (p.slug)}
								<option value={p.slug}>{p.area ? `${p.area} · ` : ''}{p.title}</option>
							{/each}
						</select>
						{#if newPage?.editable}
							<label class="check small dec-append">
								<input type="checkbox" name="append_kb" value="1" bind:checked={appendKb} />
								Append to page
							</label>
						{/if}
						<button class="btn small primary" type="submit" disabled={busy}>Add</button>
					</div>
				{/if}
			</form>
		</li>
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
		align-items: flex-start;
		gap: 11px;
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
	.dec-select {
		max-width: 100%;
		flex: 1 1 180px;
		min-width: 0;
		padding: 5px 10px;
		font-size: 0.85rem;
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
	@media (hover: none) {
		.rem-del {
			opacity: 1;
		}
	}
</style>
