<script lang="ts">
	import { page } from '$app/state';
	import { backdropClose, opensDialog } from '$lib/actions.js';
	import Field from '$lib/components/Field.svelte';
	import KbLayoutEditor from '$lib/components/KbLayoutEditor.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { formatTimestamp } from '$lib/dates';
	import { isExec } from '$lib/perm';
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
		{#if !editingLayout}<button type="button" class="btn primary" aria-haspopup="dialog" aria-controls="new-kb-doc" use:opensDialog={'new-kb-doc'}>New document</button>{/if}
		<a class="btn" href="/handbook/handbook.pdf" target="_blank" rel="noopener" data-sveltekit-reload>Handbook PDF</a>
		<a class="btn" href="/handbook/constitution" data-sveltekit-reload>Constitution</a>
	{/snippet}
</PageHead>

<dialog id="new-kb-doc" class="members-dialog" aria-labelledby="new-kb-doc-title" use:backdropClose>
	<div class="members-dialog-content stack">
		<header><h2 id="new-kb-doc-title">New document</h2><form method="dialog"><button class="btn small">Close</button></form></header>
		<form method="post" action="?/create" class="stack">
			<Field label="Title"><input name="title" maxlength={120} required placeholder="Document title" /></Field>
			<Field label={t.sectionLabel}><input name="area" maxlength={60} list="kb-areas" value={data.areas[0]?.name ?? 'Project & teams'} /><datalist id="kb-areas">{#each data.areas as a}<option value={a.name}></option>{/each}</datalist></Field>
			{#if exec}<Field label="Access"><select name="audience"><option value="members">Every member</option><option value="execs">Execs only</option></select></Field>{/if}
			<div><button class="btn primary">Create</button></div>
		</form>
	</div>
</dialog>

{#if editingLayout && data.structure}
	<KbLayoutEditor doc={data.structure} base={data.structureBase} errors={form?.layoutErrors ?? []} draft={form?.layoutDraft ?? null} draftNote={form?.layoutNote ?? ''} />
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
	<p class="empty">Nothing here yet.</p>
{/each}
{/if}

{#if !editingLayout}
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

{#if exec && data.removed.length}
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

<style>
	.kb-area, .kb-new { margin-bottom: 16px; max-width: 46rem; }
	.kb-area-desc { margin: -4px 0 12px; }
	.kb-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
	.kb-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; min-width: 0; }
	.kb-list a { font-weight: 600; overflow-wrap: anywhere; }
	.kb-removed { justify-content: space-between; }
</style>
