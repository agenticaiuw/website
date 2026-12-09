<script lang="ts">
	import CommitHistory from '$lib/components/CommitHistory.svelte';
	import Field from '$lib/components/Field.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import type { KbStructureDocument } from '$lib/site';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	let raw = $state('');
	let note = $state('');
	let copyLabel = $state('Copy JSON');

	const pretty = (s: string) => { try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } };

	$effect(() => {
		raw = form?.layoutDraft ? pretty(form.layoutDraft) : data.json;
		note = form?.layoutNote ?? '';
	});

	const parsed = $derived.by((): { doc: KbStructureDocument | null; error: string | null } => {
		try {
			const obj = JSON.parse(raw);
			if (!obj || typeof obj !== 'object' || !Array.isArray(obj.sections)) return { doc: null, error: 'Root must have a "sections" array.' };
			return { doc: obj as KbStructureDocument, error: null };
		} catch (e) {
			return { doc: null, error: e instanceof Error ? e.message : 'Invalid JSON' };
		}
	});

	const terms = $derived({ ...data.doc.terminology, ...parsed.doc?.terminology });

	async function copyJson() {
		try { await navigator.clipboard.writeText(raw); copyLabel = 'Copied'; setTimeout(() => (copyLabel = 'Copy JSON'), 1500); } catch {}
	}

	function downloadJson() {
		const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
		const a = Object.assign(document.createElement('a'), { href: url, download: 'kb-structure.json' });
		a.click();
		URL.revokeObjectURL(url);
	}
</script>

<a class="hint" href="/handbook">← {data.doc.terminology.hubLabel}</a>
<PageHead title="Edit {data.doc.terminology.hubLabel} structure">
	{#snippet actions()}
		<button type="button" class="btn small" onclick={() => (raw = pretty(raw))} disabled={!!parsed.error}>Format</button>
		<button type="button" class="btn small" onclick={copyJson}>{copyLabel}</button>
		<button type="button" class="btn small" onclick={downloadJson}>Download</button>
	{/snippet}
</PageHead>

{#if form?.layoutErrors?.length}
	<div class="card error-box" role="alert">
		<ul>{#each form.layoutErrors as err}<li>{err}</li>{/each}</ul>
	</div>
{/if}

<div class="structure-grid">
	<form method="post" action="?/save" class="card stack">
		<input type="hidden" name="base" value={String(data.base)} />
		<div class="bar">
			<span class="section-title" style="margin:0">JSON</span>
			<span class="json-badge" class:good={!parsed.error} class:bad={!!parsed.error}>{parsed.error ? 'Syntax error' : 'Valid'}</span>
		</div>
		{#if parsed.error}<p class="json-err" role="alert">{parsed.error}</p>{/if}
		<textarea name="json" class="json-area" spellcheck="false" rows={26} bind:value={raw} aria-label="Structure JSON"></textarea>
		<Field label="Commit message"><input name="note" maxlength={200} bind:value={note} /></Field>
		<div class="row">
			<button class="btn primary" disabled={!!parsed.error}>Save</button>
			<a class="btn ghost" href="/handbook?layout">Visual editor</a>
			<a class="btn ghost" href="/handbook">Cancel</a>
		</div>
	</form>

	<aside class="card stack preview" aria-label="Tree preview">
		<h2 class="section-title" style="margin:0">Preview</h2>
		{#if parsed.doc}
			<div class="tree">
				{#each parsed.doc.sections as sec, si (si)}
					<div class="tree-sec">
						<div class="tree-head"><strong>{sec.name || '(unnamed)'}</strong><span class="hint">{Array.isArray(sec.pages) ? sec.pages.length : 0}</span></div>
						{#if Array.isArray(sec.pages) && sec.pages.length}
							<ul class="tree-pages">
								{#each sec.pages as pg, pi (pi)}
									<li class:rem={pg.removed}>
										<div class="tree-head">
											<span>{pg.title || '(untitled)'}</span>
											<code class="hint">/{pg.slug || '…'}</code>
											{#if pg.audience === 'execs'}<span class="tag">Execs</span>{/if}
											{#if !pg.id && !pg.removed}<span class="tag">New</span>{/if}
											{#if pg.removed}<span class="tag">Remove</span>{/if}
										</div>
										{#if Array.isArray(pg.blocks) && pg.blocks.length}
											<ul class="tree-blocks">
												{#each pg.blocks as blk, bi (bi)}
													<li><code>{blk.key}</code> {blk.title}{#if Array.isArray(blk.fields)} <span class="hint">({blk.fields.length})</span>{/if}</li>
												{/each}
											</ul>
										{/if}
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				{/each}
			</div>
		{:else}
			<p class="hint">Fix JSON syntax to preview.</p>
		{/if}
	</aside>
</div>

{#if data.commits.length}<CommitHistory commits={data.commits} zone={data.zone} here="/handbook/structure" startOpen={false} />{/if}

<style>
	.error-box { margin-bottom: 16px; border-color: rgba(248,113,113,.45); background: rgba(248,113,113,.08); }
	.error-box ul { margin: 0; padding-left: 20px; }
	.structure-grid { display: grid; grid-template-columns: minmax(0,1.55fr) minmax(260px,1fr); gap: 16px; align-items: start; }
	.bar, .row, .tree-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
	.bar { justify-content: space-between; }
	.json-badge { font-size: 12px; font-weight: 600; padding: 2px 9px; border-radius: 999px; border: 1px solid var(--line); }
	.json-badge.good { color: #4ade80; }
	.json-badge.bad, .json-err { color: #f87171; }
	.json-err { margin: 0; font-size: 13px; font-family: var(--mono); }
	.json-area { width: 100%; min-height: 460px; font-family: var(--mono); font-size: 12.5px; line-height: 1.5; tab-size: 2; resize: vertical; }
	.preview { position: sticky; top: 16px; max-height: calc(100vh - 32px); overflow-y: auto; }
	.tree { display: grid; gap: 10px; }
	.tree-sec { padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; }
	.tree-pages { list-style: none; margin: 6px 0 0; padding: 0 0 0 10px; border-left: 2px solid var(--line); display: grid; gap: 6px; font-size: 13px; }
	.tree-blocks { list-style: none; margin: 3px 0 0; padding: 0 0 0 10px; display: grid; gap: 2px; font-size: 12px; color: var(--muted); }
	.rem { opacity: .55; text-decoration: line-through; }
	@media (max-width: 960px) { .structure-grid { grid-template-columns: minmax(0,1fr); } .preview { position: static; max-height: none; } }
</style>
