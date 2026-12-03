<script lang="ts">
	import Markdown from './Markdown.svelte';
	import type { Backlink } from '$lib/server/backlinks';

	let { items = [], heading = 'Referenced in' }: { items: Backlink[]; heading?: string } = $props();
</script>

{#if items.length > 0}
	<section class="backlinks-section stack">
		<h2 class="section-title" style="margin: 0;">
			{heading} <span class="count">{items.length}</span>
		</h2>
		<div class="stack" style="gap: 8px;">
			{#each items as b}
				<div class="card backlink-card">
					<p class="backlink-head">
						<a href={b.href} target="_blank" rel="noopener noreferrer">{b.title}</a>
						{#if b.subtitle}<span class="muted"> · {b.subtitle}</span>{/if}
					</p>
					{#if b.snippet}
						<div class="backlink-snippet">
							<Markdown text={b.snippet} />
						</div>
					{/if}
				</div>
			{/each}
		</div>
	</section>
{/if}

<style>
	.backlinks-section {
		margin-top: 24px;
		gap: 10px;
	}
	.backlink-card {
		padding: 10px 14px;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.backlink-head {
		margin: 0;
		font-size: 0.88rem;
		font-weight: 600;
	}
	.backlink-snippet {
		font-size: 0.9rem;
	}
</style>
