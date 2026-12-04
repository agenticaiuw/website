<script lang="ts">
	import { enhance } from '$app/forms';
	import Empty from '$lib/components/Empty.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { formatTimestamp } from '$lib/dates';
	import type { HistoryEntry } from './+page.server';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Filter = 'all' | HistoryEntry['category'];
	let filter = $state<Filter>('all');
	let query = $state('');

	const counts = $derived.by(() => {
		const c = { all: data.entries.length, outreach: 0, knowledge: 0, meeting: 0, task: 0, other: 0 };
		for (const e of data.entries) c[e.category] += 1;
		return c;
	});

	const visible = $derived.by(() => {
		const q = query.trim().toLowerCase();
		return data.entries.filter((e) => {
			if (filter !== 'all' && e.category !== filter) return false;
			if (!q) return true;
			return (
				e.summary.toLowerCase().includes(q) ||
				e.editor_name.toLowerCase().includes(q) ||
				e.badge.toLowerCase().includes(q) ||
				e.meta.toLowerCase().includes(q) ||
				e.payloadPreview.toLowerCase().includes(q)
			);
		});
	});
</script>

<div class="stack history-wrap">
	<PageHead
		eyebrow="Exec audit log"
		title="Edit history"
		sub="Every edit across the Hub is recorded here. Grants & Contacts snapshots can be restored with one click — even deleted records."
	/>

	<div class="history-controls">
		<div class="seg history-tabs" role="group" aria-label="Filter edit history">
			<button type="button" class:active={filter === 'all'} onclick={() => (filter = 'all')}>
				All ({counts.all})
			</button>
			<button type="button" class:active={filter === 'outreach'} onclick={() => (filter = 'outreach')}>
				Grants &amp; Contacts ({counts.outreach})
			</button>
			<button type="button" class:active={filter === 'knowledge'} onclick={() => (filter = 'knowledge')}>
				Knowledge base ({counts.knowledge})
			</button>
			<button type="button" class:active={filter === 'meeting'} onclick={() => (filter = 'meeting')}>
				Meetings ({counts.meeting})
			</button>
			<button type="button" class:active={filter === 'task'} onclick={() => (filter = 'task')}>
				Tasks ({counts.task})
			</button>
			<button type="button" class:active={filter === 'other'} onclick={() => (filter = 'other')}>
				Other ({counts.other})
			</button>
		</div>
		<input
			type="search"
			bind:value={query}
			placeholder="Search edits, pages, or editors…"
			aria-label="Search edit history"
			class="history-search"
		/>
	</div>

	{#if visible.length}
		<section class="card">
			<ul class="history-list">
				{#each visible as e (e.uid)}
					<li class="history-item">
						<div class="history-main">
							<div class="history-top">
								<span class="tag history-badge">{e.badge}</span>
								{#if e.href}
									<a href={e.href} class="history-summary">{e.summary}</a>
								{:else}
									<strong class="history-summary">{e.summary}</strong>
								{/if}
							</div>
							<div class="muted small history-sub">
								<span>{e.editor_name}</span>
								<span>·</span>
								<span>{formatTimestamp(e.created_at, data.zone)}</span>
								{#if e.meta}
									<span>·</span>
									<span>{e.meta}</span>
								{/if}
							</div>
							{#if e.payloadPreview}
								<p class="muted small history-payload">{e.payloadPreview}</p>
							{/if}
						</div>
						{#if e.restorable}
							<form
								method="post"
								action="?/restoreOutreach"
								use:enhance
								onsubmit={(ev) => {
									if (!confirm('Restore this Grants & Contacts record (notes, people, requests, meetings, emails, and files) to its state right before this edit?')) {
										ev.preventDefault();
									}
								}}
							>
								<input type="hidden" name="history_id" value={e.history_id} />
								<button class="btn small">Restore</button>
							</form>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{:else}
		<Empty>{query.trim() || filter !== 'all' ? 'No matching edits.' : 'No edits recorded yet.'}</Empty>
	{/if}
</div>

<style>
	.history-wrap {
		max-width: 920px;
	}
	.history-controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px 14px;
	}
	.history-tabs {
		display: inline-flex;
		flex-wrap: wrap;
		padding: 2px;
		gap: 2px;
	}
	.history-tabs button {
		border: 0;
		background: transparent;
		color: var(--muted);
		font: 600 0.8rem/1.2 var(--sans);
		padding: 6px 10px;
		border-radius: 7px;
		cursor: pointer;
	}
	.history-tabs button.active {
		background: var(--raised);
		color: var(--fg);
	}
	.history-search {
		flex: 1 1 220px;
		max-width: 320px;
	}
	.history-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 8px;
	}
	.history-item {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px 14px;
		padding: 10px 12px;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 45%, var(--bg));
	}
	.history-main {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
		flex: 1 1 320px;
	}
	.history-top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 8px;
		min-width: 0;
	}
	.history-badge {
		flex: none;
		font-size: 0.72rem;
	}
	.history-summary {
		color: var(--fg);
		font-weight: 600;
		font-size: 0.93rem;
		text-decoration: none;
		overflow-wrap: anywhere;
	}
	a.history-summary:hover {
		text-decoration: underline;
	}
	.history-sub {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 6px;
		overflow-wrap: anywhere;
	}
	.history-payload {
		margin: 2px 0 0;
		font-family: var(--mono, ui-monospace, monospace);
		font-size: 0.78rem;
		opacity: 0.85;
		overflow-wrap: anywhere;
	}
</style>
