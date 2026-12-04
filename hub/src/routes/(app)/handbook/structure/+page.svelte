<script lang="ts">
	import CommitHistory from '$lib/components/CommitHistory.svelte';
	import Field from '$lib/components/Field.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import SignHint from '$lib/components/SignHint.svelte';
	import type { KbStructureDocument } from '$lib/kb-doc';
	import { signedCommit } from '$lib/passkey-client';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();

	let raw = $state('');
	let note = $state('');
	let copyLabel = $state('Copy JSON');

	const pretty = (s: string) => {
		try {
			return JSON.stringify(JSON.parse(s), null, 2);
		} catch {
			return s;
		}
	};

	$effect(() => {
		raw = form?.layoutDraft ? pretty(form.layoutDraft) : data.json;
		note = form?.layoutNote ?? '';
	});

	const parsed = $derived.by((): { doc: KbStructureDocument | null; error: string | null } => {
		try {
			const obj = JSON.parse(raw);
			if (!obj || typeof obj !== 'object' || !Array.isArray(obj.sections)) {
				return { doc: null, error: 'Root must be an object with a "sections" array.' };
			}
			return { doc: obj as KbStructureDocument, error: null };
		} catch (e) {
			return { doc: null, error: e instanceof Error ? e.message : 'Invalid JSON' };
		}
	});

	const terms = $derived({
		hubLabel: parsed.doc?.terminology?.hubLabel || data.doc.terminology.hubLabel,
		sectionLabel: parsed.doc?.terminology?.sectionLabel || data.doc.terminology.sectionLabel,
		pageLabel: parsed.doc?.terminology?.pageLabel || data.doc.terminology.pageLabel,
		blockLabel: parsed.doc?.terminology?.blockLabel || data.doc.terminology.blockLabel,
		fieldLabel: parsed.doc?.terminology?.fieldLabel || data.doc.terminology.fieldLabel
	});

	function formatJson() {
		try {
			raw = JSON.stringify(JSON.parse(raw), null, 2);
		} catch {
			// Leave raw untouched if invalid JSON; error banner shows the exact syntax issue.
		}
	}

	async function copyJson() {
		try {
			await navigator.clipboard.writeText(raw);
			copyLabel = 'Copied!';
			setTimeout(() => (copyLabel = 'Copy JSON'), 1500);
		} catch {
			copyLabel = 'Copy failed';
		}
	}

	function downloadJson() {
		const blob = new Blob([raw], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = 'kb-structure.json';
		a.click();
		URL.revokeObjectURL(url);
	}
</script>

<a class="hint" href="/handbook">← {data.doc.terminology.hubLabel}</a>
<PageHead
	eyebrow="Admin · Schema & Naming"
	title="Edit {data.doc.terminology.hubLabel} structure"
	sub="Rename layers, sections, pages, blocks, and field labels — or reorder and create pages — in one signed JSON config."
>
	{#snippet actions()}
		<button type="button" class="btn small" onclick={formatJson} disabled={!!parsed.error}>Format JSON</button>
		<button type="button" class="btn small" onclick={copyJson}>{copyLabel}</button>
		<button type="button" class="btn small" onclick={downloadJson}>Download .json</button>
	{/snippet}
</PageHead>

<section class="card layer-guide" aria-label="Knowledge base layers">
	<div class="layer-pills">
		<div class="layer-pill">
			<span class="layer-num">Layer 1</span>
			<strong>{terms.sectionLabel}</strong>
			<span class="hint">Top-level group on the index (e.g. The club, How we work)</span>
		</div>
		<span class="layer-arrow" aria-hidden="true">→</span>
		<div class="layer-pill">
			<span class="layer-num">Layer 2</span>
			<strong>{terms.pageLabel}</strong>
			<span class="hint">URL slug, title, Markdown doc &amp; audience</span>
		</div>
		<span class="layer-arrow" aria-hidden="true">→</span>
		<div class="layer-pill">
			<span class="layer-num">Layer 3</span>
			<strong>{terms.blockLabel}</strong>
			<span class="hint">Structured data card on a page (e.g. Club basics, Join)</span>
		</div>
		<span class="layer-arrow" aria-hidden="true">→</span>
		<div class="layer-pill">
			<span class="layer-num">Layer 4</span>
			<strong>{terms.fieldLabel}</strong>
			<span class="hint">Individual input label, hint &amp; value inside a block</span>
		</div>
	</div>
	<p class="hint" style="margin: 10px 0 0;">
		Edit <code>"terminology"</code> to rename any layer across the Hub. Reorder arrays to change display order, edit names/slugs/labels, move blocks between pages, or add a new page object (without an <code>"id"</code>) to create one. Set <code>"removed": true</code> on a non-team page without blocks to archive it.
	</p>
</section>

{#if form?.layoutErrors?.length}
	<div class="card error-box" role="alert">
		<strong>Couldn’t save structure:</strong>
		<ul>
			{#each form.layoutErrors as err}<li>{err}</li>{/each}
		</ul>
	</div>
{/if}

<div class="structure-grid">
	<form method="post" action="?/save" class="card stack structure-editor-card" use:signedCommit={{ kind: 'structure', hasPasskey: !!data.hasPasskey }}>
		<input type="hidden" name="base" value={String(data.base)} />
		<div class="editor-status-bar">
			<span class="section-title" style="margin: 0;">Structure JSON</span>
			{#if parsed.error}
				<span class="json-badge bad" title={parsed.error}>Syntax error</span>
			{:else}
				<span class="json-badge good">Valid JSON</span>
			{/if}
		</div>
		{#if parsed.error}
			<p class="json-error-text" role="alert">{parsed.error}</p>
		{/if}
		<textarea
			name="json"
			class="json-textarea"
			spellcheck="false"
			rows={28}
			bind:value={raw}
			aria-label="Knowledge base structure JSON"
		></textarea>
		<Field label="Commit message" hint="Recorded in the structure commit log with a full JSON diff.">
			<input name="note" maxlength={200} bind:value={note} placeholder="e.g., Renamed 'The club' section and updated block labels" />
		</Field>
		<div class="row">
			<button class="btn primary" disabled={!!parsed.error}>Save structure</button>
			<a class="btn ghost" href="/handbook?layout">Use the visual editor</a>
			<a class="btn ghost" href="/handbook">Cancel</a>
		</div>
		<SignHint />
	</form>

	<aside class="card stack structure-preview" aria-label="Live structure preview">
		<h2 class="section-title" style="margin: 0;">Live tree preview</h2>
		{#if parsed.doc}
			<div class="tree-sections">
				{#each parsed.doc.sections as sec, si (si)}
					<div class="tree-section">
						<div class="tree-section-head">
							<span class="tree-tag">{terms.sectionLabel}</span>
							<strong>{sec.name || '(unnamed)'}</strong>
							<span class="hint">{Array.isArray(sec.pages) ? sec.pages.length : 0}</span>
						</div>
						{#if sec.description}<p class="hint tree-desc">{sec.description}</p>{/if}
						{#if Array.isArray(sec.pages) && sec.pages.length}
							<ul class="tree-pages">
								{#each sec.pages as pg, pi (pi)}
									<li class:tree-removed={pg.removed}>
										<div class="tree-page-head">
											<span class="tree-page-title">{pg.title || '(untitled)'}</span>
											<code class="tree-slug">/{pg.slug || '…'}</code>
											{#if pg.audience === 'execs'}<span class="tag">Execs</span>{/if}
											{#if !pg.id && !pg.removed}<span class="tag new-tag">New</span>{/if}
											{#if pg.removed}<span class="tag rem-tag">Remove</span>{/if}
										</div>
										{#if Array.isArray(pg.blocks) && pg.blocks.length}
											<ul class="tree-blocks">
												{#each pg.blocks as blk, bi (bi)}
													<li>
														<span class="tree-block-key">{blk.key}</span>
														<span>{blk.title}</span>
														{#if Array.isArray(blk.fields)}
															<span class="hint">({blk.fields.length} {terms.fieldLabel.toLowerCase()}s)</span>
														{/if}
													</li>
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
			<p class="hint">Fix the JSON syntax error on the left to preview the live hierarchy.</p>
		{/if}
	</aside>
</div>

{#if data.commits.length}
	<CommitHistory commits={data.commits} zone={data.zone} here="/handbook/structure" startOpen={false} />
{/if}

<style>
	.layer-guide { margin-bottom: 16px; }
	.layer-pills {
		display: flex;
		flex-wrap: wrap;
		align-items: stretch;
		gap: 8px;
	}
	.layer-pill {
		flex: 1 1 160px;
		display: grid;
		gap: 2px;
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--surface-2, rgba(255, 255, 255, 0.02));
	}
	.layer-num {
		font-size: 11px;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--muted);
	}
	.layer-arrow {
		align-self: center;
		color: var(--muted);
		font-weight: 700;
	}
	.error-box {
		margin-bottom: 16px;
		border-color: rgba(248, 113, 113, 0.45);
		background: rgba(248, 113, 113, 0.08);
	}
	.error-box ul { margin: 8px 0 0; padding-left: 20px; }
	.structure-grid {
		display: grid;
		grid-template-columns: minmax(0, 1.55fr) minmax(260px, 1fr);
		gap: 16px;
		align-items: start;
	}
	.editor-status-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.json-badge {
		font-size: 12px;
		font-weight: 600;
		padding: 2px 9px;
		border-radius: 999px;
		border: 1px solid var(--line);
	}
	.json-badge.good { color: #4ade80; border-color: rgba(74, 222, 128, 0.35); background: rgba(74, 222, 128, 0.1); }
	.json-badge.bad { color: #f87171; border-color: rgba(248, 113, 113, 0.35); background: rgba(248, 113, 113, 0.1); }
	.json-error-text { margin: 0; font-size: 13px; color: #f87171; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
	.json-textarea {
		width: 100%;
		min-height: 480px;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 12.5px;
		line-height: 1.5;
		tab-size: 2;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		overflow-y: auto;
		overflow-x: hidden;
		resize: vertical;
	}
	.row { display: flex; gap: 8px; flex-wrap: wrap; }
	.structure-preview {
		position: sticky;
		top: 16px;
		max-height: calc(100vh - 32px);
		overflow-y: auto;
		overflow-x: hidden;
	}
	.tree-sections { display: grid; gap: 14px; }
	.tree-section {
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
	}
	.tree-section-head {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
	}
	.tree-tag {
		font-size: 11px;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		padding: 1px 6px;
		border-radius: 6px;
		background: rgba(148, 163, 184, 0.14);
		color: var(--muted);
	}
	.tree-desc { margin: 4px 0 0; font-size: 12.5px; }
	.tree-pages {
		list-style: none;
		margin: 8px 0 0;
		padding: 0 0 0 10px;
		border-left: 2px solid var(--line);
		display: grid;
		gap: 8px;
	}
	.tree-removed { opacity: 0.55; text-decoration: line-through; }
	.tree-page-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 5px;
		font-size: 13.5px;
	}
	.tree-page-title { font-weight: 600; }
	.tree-slug { font-size: 11.5px; color: var(--muted); }
	.new-tag { color: #4ade80; }
	.rem-tag { color: #f87171; }
	.tree-blocks {
		list-style: none;
		margin: 4px 0 0;
		padding: 0 0 0 10px;
		display: grid;
		gap: 3px;
		font-size: 12.5px;
	}
	.tree-blocks li {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 5px;
	}
	.tree-block-key {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 11.5px;
		padding: 0 5px;
		border-radius: 4px;
		background: rgba(148, 163, 184, 0.14);
	}
	@media (max-width: 960px) {
		.structure-grid { grid-template-columns: minmax(0, 1fr); }
		.structure-preview { position: static; max-height: none; }
		.layer-arrow { display: none; }
	}
</style>
