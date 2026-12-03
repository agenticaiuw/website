<script lang="ts">
	import { page } from '$app/state';
	import Empty from '$lib/components/Empty.svelte';
	import Field from '$lib/components/Field.svelte';
	import KbLayoutEditor from '$lib/components/KbLayoutEditor.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { formatTimestamp } from '$lib/dates';
	import { canRunBusiness, isExec } from '$lib/perm';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const exec = $derived(isExec(data.viewer));
	const t = $derived(data.terminology);
	const editingLayout = $derived(exec && !!data.structure && (page.url.searchParams.has('layout') || !!form?.layoutErrors));
</script>

<PageHead title={t.hubLabel} sub={editingLayout ? `Click any title to rename; use the arrows or dropdowns to reorder.` : undefined}>
	{#snippet actions()}
		{#if exec}
			{#if editingLayout}
				<a class="btn ghost" href="/handbook">Cancel</a>
			{:else}
				<a class="btn" href="/handbook?layout">Organize</a>
			{/if}
		{/if}
		{#if canRunBusiness(data.viewer) && !editingLayout}
			<a class="btn" href="/site/history">Website history</a>
		{/if}
		<a class="btn" href="/handbook/constitution" data-sveltekit-reload>Constitution</a>
	{/snippet}
</PageHead>

{#if editingLayout && data.structure}
	<KbLayoutEditor doc={data.structure} base={data.structureBase} hasPasskey={!!data.hasPasskey} errors={form?.layoutErrors ?? []} draft={form?.layoutDraft ?? null} draftNote={form?.layoutNote ?? ''} />
{:else}
{#each data.areas as area (area.name)}
	<section class="card kb-area" aria-label={area.name}>
		<h2 class="section-title">{area.name}</h2>
		{#if area.description}<p class="hint kb-area-desc">{area.description}</p>{/if}
		<ul class="kb-list">
			{#each area.pages as p (p.id)}
				{@const meta = [p.published ? 'On the website' : '', p.audience === 'execs' ? 'Execs only' : '', p.edited_at ? `Changed ${formatTimestamp(p.edited_at, data.zone)}` : ''].filter(Boolean).join(' · ')}
				<li>
					<a href="/handbook/{p.slug}">{p.title}</a>
					{#if meta}<span class="hint">{meta}</span>{/if}
				</li>
			{/each}
		</ul>
	</section>
{:else}
	<Empty>Nothing here yet.</Empty>
{/each}
{/if}

{#if !editingLayout}
{#if data.websiteVars?.length}
	<section class="card kb-area" aria-label="Website and club variables">
		<h2 class="section-title">Website &amp; club variables</h2>
		<p class="hint kb-area-desc">Shared facts and copy shown across agenticaiuw.com and live <code>&#123;&#123;variables&#125;&#125;</code> in the Knowledge Base. Edit any block directly on its KB page.</p>
		<ul class="kb-list">
			{#each data.websiteVars as v (v.key)}
				<li>
					<a href={canRunBusiness(data.viewer) ? v.editHref : v.href}>{v.title}</a>
					<span class="hint">{v.fields} · on {v.pageTitle}</span>
				</li>
			{/each}
		</ul>
	</section>
{/if}
{#if data.archive.length}
	<details class="card disclose kb-area" id="archive" open={page.url.hash === '#archive'}>
		<summary>File archive</summary>
		{#each data.archive as group}
			<h3>{group.place}</h3>
			<ul class="kb-list">{#each group.files as file}
				<li><a href="/files/{encodeURIComponent(file.key)}" data-sveltekit-reload>{file.name}</a></li>
			{/each}</ul>
		{/each}
	</details>
{/if}

{#if exec}
	<details class="card disclose kb-new">
		<summary>New {t.pageLabel.toLowerCase()}</summary>
		<form method="post" action="?/create" class="stack">
			<div class="kb-new-fields">
				<Field label="Title"><input name="title" maxlength={120} required /></Field>
				<Field label={t.sectionLabel} hint="Pick one or type a new one.">
					<input name="area" maxlength={60} list="kb-areas" />
					<datalist id="kb-areas">{#each data.areas as a}<option value={a.name}></option>{/each}</datalist>
				</Field>
				<Field label="Who can read it">
					<select name="audience"><option value="members">Every member</option><option value="execs">Execs only</option></select>
				</Field>
			</div>
			<div><button class="btn primary">Create and write it</button></div>
		</form>
	</details>
	{#if data.removed.length}
		<details class="card disclose kb-new">
			<summary>Removed {t.pageLabel.toLowerCase()}s ({data.removed.length})</summary>
			<ul class="kb-list">
				{#each data.removed as p (p.id)}
					<li class="kb-removed">
						<span>{p.title} <span class="hint">· Removed {formatTimestamp(p.removed_at, data.zone)}</span></span>
						<form method="post" action="?/restore">
							<input type="hidden" name="id" value={p.id} />
							<button class="btn small" aria-label="Put back {p.title}">Put back</button>
						</form>
					</li>
				{/each}
			</ul>
		</details>
	{/if}
{/if}
{/if}

<style>
	.kb-area, .kb-new { margin-bottom: 16px; max-width: 46rem; }
	.kb-area-desc { margin: -4px 0 12px; }
	.kb-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
	.kb-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; min-width: 0; }
	.kb-list a { font-weight: 600; overflow-wrap: anywhere; }
	.kb-removed { justify-content: space-between; }
	.kb-new-fields { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
	@media (max-width: 640px) {
		.kb-new-fields { grid-template-columns: minmax(0, 1fr); }
	}
</style>
