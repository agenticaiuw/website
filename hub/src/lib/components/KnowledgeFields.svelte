<script lang="ts">
	import { page } from '$app/state';
	import { siteForm } from '$lib/actions.js';
	import Markdown from './Markdown.svelte';
	import SiteFields from './SiteFields.svelte';
	import { PAGE_HREF, SITE, type Field } from '$lib/site';
	import type { Sources } from '$lib/knowledge-sources';
	import { fillLive, type Live } from '$lib/live';
	import type { publicFields, savePublicFields } from '$lib/server/knowledge-public';
	type Entry = Awaited<ReturnType<typeof publicFields>>[number];
	type Result = Awaited<ReturnType<typeof savePublicFields>>['data'];
	type Data = Record<string, unknown>;
	/** `open`: the page is being edited, so this block's fields are open too. `embedded`: sits inside the unified KB page card instead of its own floating box. */
	let {field, here, live, result, sources, open = false, embedded = false, guard, action}: {field:Entry; here:string; sources:Sources; live:Live; result?:Result|null; open?:boolean; embedded?:boolean; guard?:(e: Event) => void; action?:string} = $props();
	const section = $derived(field.section);
	const editing = $derived(!!field.editor && (open || page.url.searchParams.get('field') === section.key || !!result));
	const publicUrl = $derived(SITE + (section.key === 'project' ? '/hive/' : PAGE_HREF[section.page] ?? '/'));
	const rows = $derived((field.display.items ?? []) as Data[]);
	const editableFields = $derived(section.key === 'teams' ? section.fields.filter((f) => f.k !== 'items') : section.fields);
	function publicLink(value: unknown) {
		const href = fillLive(String(value ?? ''),live).trim();
		if (!href) return '';
		try {
			const url = new URL(href,SITE);
			return ['https:','http:','mailto:'].includes(url.protocol) ? url.href : '';
		} catch { return ''; }
	}
</script>

{#snippet inline(fields: Field[], entry: Data)}
	{@const parts = fields
		.filter((f) => f.t !== 'list' && f.t !== 'group' && f.t !== 'strings' && f.t !== 'member' && f.t !== 'team')
		.map((f) => ({ f, v: fillLive(String(entry[f.k] ?? ''), live).trim() }))
		.filter((p) => p.v && p.v !== 'false')}
	<span class="row-line">
		{#if entry.name && fields.some((f) => f.t === 'member' || f.t === 'team')}<strong>{String(entry.name)}</strong>{/if}
		{#each parts as p, i (p.f.k)}
			{#if p.f.t === 'url' || /^https?:\/\//.test(p.v)}
				<a class="row-link" href={p.v} target="_blank" rel="noopener noreferrer">{p.v.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>
			{:else if i === 0 && !entry.name}
				<strong>{p.v}</strong>
			{:else}
				<span class="row-val">{p.v}</span>
			{/if}
		{/each}
	</span>
{/snippet}

{#snippet values(fields: Field[], entry: Data)}
	<dl class="kv">
		{#each fields as f}
			{@const val = entry[f.k]}
			{#if f.t === 'member' || f.t === 'team'}
				{#if entry.name}<dt>{f.label}</dt><dd>{String(entry.name)}</dd>{/if}
			{:else if f.t === 'list' && Array.isArray(val) && val.length}
				<dt>{f.label}</dt><dd><ul class="rows">{#each val as item}<li>{@render inline(f.fields, item)}</li>{/each}</ul></dd>
			{:else if f.t === 'group' && val && typeof val === 'object'}
				<dt>{f.label}</dt><dd>{@render values(f.fields, val as Data)}</dd>
			{:else if f.t === 'strings' && Array.isArray(val) && val.length}
				<dt>{f.label}</dt><dd><ul class="rows">{#each val as line}<li><Markdown text={fillLive(String(line), live)} /></li>{/each}</ul></dd>
			{:else if val !== '' && (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')}
				<dt>{f.label}</dt><dd>{#if typeof val === 'string' && (f.t === 'long' || f.t === 'rich')}<Markdown text={fillLive(val, live)} />{:else if f.t === 'url' && publicLink(val)}<a href={publicLink(val)} target="_blank" rel="noopener noreferrer">{fillLive(String(val), live)}</a>{:else if typeof val === 'boolean'}{val ? 'Yes' : 'No'}{:else}{fillLive(String(val), live)}{/if}</dd>
			{/if}
		{/each}
	</dl>
{/snippet}

<section class={embedded ? 'topic-field topic-embedded' : 'card topic-field'} id={section.key}>
	<header>
		<div class="field-title-row">
			<h2>{section.key === 'reasons' ? fillLive(String(field.display.heading || section.title), live) : section.title}</h2>
			<a class="web-badge" href={publicUrl} target="_blank" rel="noopener noreferrer">On website ↗</a>
		</div>
		{#if field.editor && !editing}
			<div class="controls">
				<a class="hint" href="/site/{section.key}/history">History</a>
				<a class="btn small" href="{here}?field={section.key}#{section.key}">Edit</a>
			</div>
		{/if}
	</header>
	{#if editing && field.editor}
		<form method="post" action={action ?? `${here}?/publicFields`} class="stack" data-native-submit use:siteForm onsubmit={guard}>
			<input type="hidden" name="data" /><input type="hidden" name="base" value={field.editor.base} />
			<input type="hidden" name="section" value={section.key} />
			{#if result?.errors.length}<ul>{#each result.errors as reason}<li>{reason}</li>{/each}</ul>{/if}
			{#if result?.staleShown}<p>This section changed while you were editing. Review the <a href={here + '#' + section.key}>current version</a> before saving.</p>{/if}
			<div data-site-root class="stack"><SiteFields {sources} {live} listSection={section.key} fields={editableFields} data={result?.data ?? field.editor.data} teams={field.editor.teams} board={field.editor.board} /></div>
			{#if section.key === 'teams'}
				<p class="hint">Each team’s description, semester goals, and code folders are edited on that team’s own page.</p>
			{/if}
			<label class="field"><span class="label">Change note (optional)</span><input name="note" maxlength="200" value={result?.note ?? ''} /></label>
			<div><button class="btn primary">Save to website</button>{#if !open} <a class="btn" href={here + '#' + section.key}>Cancel</a>{/if}</div>
		</form>
	{:else if section.key === 'teams'}
		{@render values(editableFields, field.display)}
		{#if field.teamLinks?.length}
			<div class="team-dir">
				<h3>Teams</h3>
				<p class="hint">Each team’s public description, goals, and code folders are edited on its own team page.</p>
				<ul class="entries">
					{#each field.teamLinks as t (t.teamId)}
						<li>
							<div>
								<strong>{#if t.slug}<a href="/handbook/{t.slug}#team-website">{t.name}</a>{:else}{t.name}{/if}</strong>
								{#if t.line}<p class="team-dir-line">{t.line}</p>{/if}
							</div>
							{#if t.slug}
								<a class="btn small" href="/handbook/{t.slug}?field=team-website#team-website">Edit on {t.short}</a>
							{/if}
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{:else if section.key === 'stats' || section.key === 'reasons'}
		<ul class="entries">
			{#each rows as row,i}
				<li>
					<div>
						{#if section.key === 'stats'}
							<strong>{row.approx ? '≈ ' : ''}{Number(row.n).toLocaleString('en-US')}</strong> {row.label}
						{:else}
							<h3>{fillLive(String(row.title),live)}</h3>
							<Markdown text={fillLive(String(row.body),live)} />
							{#if publicLink(row.linkHref)}<a href={publicLink(row.linkHref)}>{row.linkLabel || row.linkHref}</a>{/if}
						{/if}
					</div>

				</li>
			{/each}
		</ul>
	{:else}
		{@render values(section.fields, field.display)}
	{/if}
</section>

<style>
	.topic-field {max-width: 46rem; margin-top: 1rem; overflow-wrap: anywhere}
	.topic-embedded {max-width: none; margin-top: 1.5rem; padding-top: 1.35rem; border-top: 1px solid var(--line)}
	.topic-embedded:first-child {margin-top: 0; padding-top: 0; border-top: 0}
	header, .controls, .entries li, .field-title-row {display: flex; align-items: center; gap: .6rem}
	header, .entries li {justify-content: space-between}
	header, .field-title-row {flex-wrap: wrap}
	h2, h3 {margin: 0}
	.topic-embedded h2 {font-size: 1.12rem}
	.web-badge {display: inline-flex; align-items: center; height: 22px; padding: 0 9px; border-radius: 999px; background: color-mix(in srgb, var(--good) 14%, var(--surface-2)); border: 1px solid color-mix(in srgb, var(--good) 32%, var(--line)); color: var(--good); font-size: 11.5px; font-weight: 600; text-decoration: none; white-space: nowrap}
	.web-badge:hover {background: color-mix(in srgb, var(--good) 22%, var(--surface-2)); text-decoration: none}
	.entries {list-style: none; padding: 0; margin: 0}
	.entries li {padding: .85rem 0; border-top: 1px solid var(--line); align-items: start}
	.entries li > div {min-width: 0}
	.entries li > a {flex-shrink: 0}
	dl.kv {display: grid; grid-template-columns: minmax(8rem, 12rem) minmax(0, 1fr); gap: 0; margin: 0.8rem 0 0}
	dl.kv > dt, dl.kv > dd {padding: 0.55rem 0; border-top: 1px solid var(--line)}
	dl.kv > dt:first-of-type, dl.kv > dt:first-of-type + dd {border-top: 0}
	dl.kv > dt {font-weight: 600; color: var(--muted); font-size: 0.92rem; padding-right: 1rem}
	dl.kv > dd {margin: 0; white-space: pre-line; min-width: 0}
	dl.kv > dd :global(p) {margin: 0}
	dl.kv dl.kv {margin: 0}
	.rows {list-style: none; padding: 0; margin: 0; display: grid; gap: 0.35rem}
	.row-line {display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.15rem 0.75rem}
	.row-val {color: var(--muted)}
	.row-link {color: var(--muted); text-decoration-color: var(--line-strong)}
	.row-link:hover {color: var(--fg)}
	@media (max-width: 640px) {
		dl.kv {grid-template-columns: minmax(0, 1fr)}
		dl.kv > dd {border-top: 0; padding-top: 0}
	}
	ul {padding-left: 1.25rem}
	.team-dir {margin-top: 1.25rem; padding-top: 1rem; border-top: 1px solid var(--line)}
	.team-dir .hint {margin: 0.25rem 0 0.75rem}
	.team-dir-line {margin: 0.2rem 0 0; color: var(--muted)}
</style>
