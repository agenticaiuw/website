<script lang="ts">
	import PageHead from '$lib/components/PageHead.svelte';
	import { formatTimestamp } from '$lib/dates';
	import type { ShownChange } from '$lib/site';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
</script>

{#snippet changeList(changes: ShownChange[])}
	{#if !changes.length}
		<p class="muted site-nochange">No differences.</p>
	{:else}
		<ul class="site-changes">
			{#each changes as ch}
				<li>
					<p class="site-change-label">{ch.label}</p>
					{#if !ch.before}<p class="site-diff"><ins>{ch.after}</ins></p>
					{:else if !ch.after}<p class="site-diff"><del>{ch.before}</del></p>
					{:else}<p class="site-diff">{#each ch.parts as p}{#if p.t === 'same'}{p.s}{:else if p.t === 'del'}<del>{p.s}</del>{:else}<ins>{p.s}</ins>{/if}{/each}</p>{/if}
				</li>
			{/each}
		</ul>
	{/if}
{/snippet}

{#if data.mode === 'version'}
	{@const v = data.version}
	<PageHead eyebrow={data.section.title} title="Version {v.id}">
		{#snippet sub()}
			{v.name ?? 'Someone'} · <time datetime={v.edited_at}>{formatTimestamp(v.edited_at, data.zone)}</time>{#if v.restored_from}{` · restored from version ${v.restored_from}`}{/if}{#if v.note}{` · “${v.note}”`}{/if}
		{/snippet}
		{#snippet actions()}
			<a class="btn" href="/site/{data.section.key}?history=1">History</a>
			{#if data.live}
				<span class="tag">Live</span>
			{:else}
				<form method="post" action="/site/{data.section.key}?/restore" class="inline" data-confirm="Make this version live again? The current text stays in the history.">
					<input type="hidden" name="id" value={v.id} />
					<button class="btn primary">Restore this version</button>
				</form>
			{/if}
		{/snippet}
	</PageHead>
	<section class="card">
		<h2 class="site-h2">What changed</h2>
		{@render changeList(data.changes)}
	</section>
{:else}
	<PageHead eyebrow="Website" title={data.section ? `${data.section.title}: history` : 'History'}>
		{#snippet actions()}<a class="btn" href={data.section ? `/site/${data.section.key}` : '/handbook'}>{data.section ? 'Back to editor' : 'Knowledge base'}</a>{/snippet}
	</PageHead>
	{#if data.entries.length}
		<ol class="site-history">
			{#each data.entries as r (r.id)}
				<li class="card site-entry">
					<div class="site-entry-head">
						<div>
							<p class="site-entry-who">
								<strong>{r.name ?? 'Someone'}</strong>
								{#if r.restored_from}restored version {r.restored_from} of{:else}edited{/if}{' '}{#if !data.section}<a href="/site/{r.section}">{r.sectionTitle}</a>{:else}{r.sectionTitle}{/if}
							</p>
							<p class="muted site-entry-when">
								<time datetime={r.edited_at}>{formatTimestamp(r.edited_at, data.zone)}</time> · Version {r.id} · {r.total} {r.total === 1 ? 'change' : 'changes'}
								{#if r.live}<span class="tag">Live</span>{/if}
							</p>
							{#if r.note}<p class="site-entry-note">“{r.note}”</p>{/if}
						</div>
						<a class="btn small" href="/site/{r.section}?v={r.id}">View</a>
					</div>
					{@render changeList(r.changes)}
					{#if r.total > 12}<p class="muted"><a href="/site/{r.section}?v={r.id}">{r.total - 12} more changes</a></p>{/if}
				</li>
			{/each}
			{#if data.section && !data.more}
				<li class="card site-entry">
					<div class="site-entry-head">
						<div>
							<p class="site-entry-who"><strong>Original site text</strong></p>
							<p class="muted site-entry-when">What this section said before editing moved to the hub.</p>
						</div>
						<form method="post" action="/site/{data.section.key}?/restoreOriginal" class="inline" data-confirm="Put back the original text? The current text stays in the history.">
							<button class="btn small">Restore</button>
						</form>
					</div>
				</li>
			{/if}
		</ol>
	{:else}
		<p class="muted">No edits yet. The site still shows its original text.</p>
	{/if}
	{#if data.more || data.before}
		<nav class="site-pager" aria-label="History pages">
			{#if data.before}<a class="btn" href={data.base}>Newest</a>{/if}
			{#if data.more}<a class="btn" href="{data.base}{data.base.includes('?') ? '&' : '?'}before={data.entries[data.entries.length - 1].id}">Older</a>{/if}
		</nav>
	{/if}
{/if}
