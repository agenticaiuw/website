<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import type { MeetingRow } from '$lib/types';

	export type ChecklistItem = { id: number; title: string; done: number };

	/** Before the meeting starts the card is for writing the list, so the add row comes first; after that it's for ticking, and the add row sits below. */
	let { m, checklist, started }: { m: MeetingRow; checklist: ChecklistItem[]; started: boolean } = $props();
	let editingId = $state<number | null>(null);
	let editDraft = $state('');
	let newTitle = $state('');
	let busy = $state(false);

	const doneCount = $derived(checklist.filter((c) => c.done).length);

	function startEdit(item: ChecklistItem) {
		editingId = item.id;
		editDraft = item.title;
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

{#snippet add()}
	<li class="rem-row rem-add">
		<span class="rem-plus" aria-hidden="true">+</span>
		<form
			method="post"
			action="/meetings/{m.id}/checklist"
			class="rem-edit-form"
			onsubmit={(e) => post(e, () => (newTitle = ''))}
		>
			<input type="hidden" name="op" value="add" />
			<input
				class="rem-input"
				name="title"
				maxlength={300}
				required
				bind:value={newTitle}
				placeholder="New checklist item…"
				aria-label="New checklist item"
			/>
		</form>
	</li>
{/snippet}

<section class="rem-panel rem-checklist" id="checklist" aria-labelledby="checklist-title">
	<header class="rem-head">
		<div class="rem-title-row">
			<span class="rem-icon" aria-hidden="true">✓</span>
			<h3 class="rem-title" id="checklist-title">Checklist</h3>
		</div>
		{#if checklist.length}
			<span class="rem-count">{doneCount}/{checklist.length}</span>
		{/if}
	</header>

	<ul class="rem-list">
		{#if !started}{@render add()}{/if}

		{#each checklist as item (item.id)}
			<li class="rem-row" class:is-done={!!item.done}>
				<form method="post" action="/meetings/{m.id}/checklist" onsubmit={(e) => post(e)} class="rem-inline">
					<input type="hidden" name="op" value="toggle" />
					<input type="hidden" name="item_id" value={item.id} />
					<button class="rem-circle" type="submit" disabled={busy} aria-label={item.done ? `Mark "${item.title}" not done` : `Mark "${item.title}" done`}>
						{#if item.done}<span class="rem-dot"></span>{/if}
					</button>
				</form>

				{#if editingId === item.id}
					<form
						method="post"
						action="/meetings/{m.id}/checklist"
						class="rem-edit-form"
						onsubmit={(e) => post(e, () => (editingId = null))}
					>
						<input type="hidden" name="op" value="edit" />
						<input type="hidden" name="item_id" value={item.id} />
						<!-- svelte-ignore a11y_autofocus -->
						<input
							class="rem-input"
							name="title"
							maxlength={300}
							required
							autofocus
							bind:value={editDraft}
							onkeydown={(e) => e.key === 'Escape' && (editingId = null)}
							onblur={(e) => {
								if (editDraft.trim() && editDraft.trim() !== item.title) e.currentTarget.form?.requestSubmit();
								else editingId = null;
							}}
						/>
					</form>
				{:else}
					<button type="button" class="rem-text" onclick={() => startEdit(item)}>{item.title}</button>
				{/if}

				<form method="post" action="/meetings/{m.id}/checklist" onsubmit={(e) => post(e)} class="rem-inline rem-del">
					<input type="hidden" name="op" value="delete" />
					<input type="hidden" name="item_id" value={item.id} />
					<button class="icon-btn small" type="submit" disabled={busy} aria-label="Remove {item.title}" title="Remove">×</button>
				</form>
			</li>
		{/each}

		{#if started}{@render add()}{/if}
	</ul>
</section>

<style>
	.rem-panel {
		background: color-mix(in srgb, var(--surface) 75%, var(--bg));
		border: 1px solid var(--line);
		border-left: 3px solid var(--accent);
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
		font-size: 0.78rem;
		font-weight: 700;
		background: color-mix(in srgb, var(--accent) 18%, transparent);
		color: var(--accent);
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
		align-items: center;
		gap: 11px;
		padding: 8px 2px;
		border-bottom: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
	}
	.rem-row:last-child {
		border-bottom: 0;
	}
	.rem-inline {
		display: flex;
		align-items: center;
		margin: 0;
	}
	.rem-circle {
		width: 20px;
		height: 20px;
		border-radius: 999px;
		border: 1.5px solid var(--muted);
		background: transparent;
		padding: 0;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		transition: border-color 0.15s ease, background-color 0.15s ease;
	}
	.rem-circle:hover {
		border-color: var(--accent);
	}
	.is-done .rem-circle {
		border-color: var(--accent);
	}
	.rem-dot {
		width: 11px;
		height: 11px;
		border-radius: 999px;
		background: var(--accent);
	}
	.rem-text {
		flex: 1;
		min-width: 0;
		text-align: left;
		background: transparent;
		border: 0;
		padding: 2px 0;
		color: var(--ink);
		font: inherit;
		line-height: 1.4;
		cursor: text;
		word-break: break-word;
	}
	.is-done .rem-text {
		text-decoration: line-through;
		color: var(--muted);
	}
	.rem-edit-form {
		flex: 1;
		min-width: 0;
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
		line-height: 1.4;
		outline: none;
		box-shadow: none;
	}
	.rem-input::placeholder {
		color: var(--muted);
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
		width: 20px;
		height: 20px;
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
