<script lang="ts">
	import { page } from '$app/state';
	import { siteForm } from '$lib/actions.js';
	import Markdown from './Markdown.svelte';
	import SiteFields from './SiteFields.svelte';
	import { fillLive, PAGE_HREF, SITE, type Edit, type Field, type Live } from '$lib/site';
	import type { publicFields, savePublicFields, TeamWebsiteEntry, TeamWebsiteShared } from '$lib/server/knowledge-public';

	type Entry = Awaited<ReturnType<typeof publicFields>>[number];
	type Result = Awaited<ReturnType<typeof savePublicFields>>['data'];
	type TeamResult = { data: { k: string; line: string; goals: string[]; code: string[]; shared?: TeamWebsiteShared }; errors: string[]; note: string; stale?: Edit; staleShown: boolean };
	type Data = Record<string, unknown>;

	let {
		field = undefined, teamWebsite = undefined, here, live = {}, result = null, teamResult = null, canSeeHistory = false, open = false, embedded = false, guard, action
	}: {
		field?: Entry; teamWebsite?: TeamWebsiteEntry; here: string; live?: Live; result?: Result | null; teamResult?: TeamResult | null;
		canSeeHistory?: boolean; open?: boolean; embedded?: boolean; guard?: (e: Event) => void; action?: string;
	} = $props();

	const section = $derived(field?.section);
	const editing = $derived(
		teamWebsite
			? !!teamWebsite.editor && (open || page.url.searchParams.get('field') === 'team-website' || !!teamResult)
			: !!field?.editor && (open || page.url.searchParams.get('field') === section?.key || !!result)
	);
	const publicUrl = $derived(
		teamWebsite
			? (teamWebsite.display?.k ? `${SITE}/teams/#${teamWebsite.display.k}` : `${SITE}/teams/`)
			: SITE + (section?.key === 'project' ? '/hive/' : PAGE_HREF[section?.page ?? ''] ?? '/')
	);
	const rows = $derived((field?.display.items ?? []) as Data[]);
	const editableFields = $derived(section?.key === 'teams' ? section.fields.filter((f) => f.k !== 'items') : section?.fields ?? []);
	const teamFormData = $derived(teamResult?.data ?? teamWebsite?.editor?.data);
	const codeHref = (f: string) => (/^https?:\/\//i.test(f) ? f : teamWebsite?.repoHref ? `${teamWebsite.repoHref}/tree/main/${f.replace(/^\/+/, '')}` : '');
	const codeLabel = (f: string) => (/^https?:\/\//i.test(f) ? f.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') : f);
	const peopleLine = $derived.by(() => {
		if (!teamWebsite) return '';
		const heads = teamWebsite.hub?.heads ?? teamWebsite.display?.heads ?? [];
		const leads = teamWebsite.hub?.leads ?? teamWebsite.display?.leads ?? [];
		return [
			heads.length ? `${heads.length === 1 ? 'Head' : 'Heads'}: ${heads.join(', ')}` : '',
			leads.length ? `${leads.length === 1 ? 'Lead' : 'Leads'}: ${leads.map((l) => (l.title ? `${l.name} (${l.title})` : l.name)).join(', ')}` : ''
		].filter(Boolean).join(' · ');
	});
	function publicLink(v: unknown) {
		const href = fillLive(String(v ?? ''), live).trim();
		if (!href) return '';
		try { const u = new URL(href, SITE); return ['https:', 'http:', 'mailto:'].includes(u.protocol) ? u.href : ''; } catch { return ''; }
	}
</script>

{#snippet inline(fields: Field[], entry: Data)}
	{@const parts = fields.filter((f) => !['list', 'group', 'strings', 'member', 'team'].includes(f.t)).map((f) => ({ f, v: fillLive(String(entry[f.k] ?? ''), live).trim() })).filter((p) => p.v && p.v !== 'false')}
	<span class="row-line">
		{#if entry.name && fields.some((f) => f.t === 'member' || f.t === 'team')}<strong>{String(entry.name)}</strong>{/if}
		{#each parts as p, i (p.f.k)}
			{#if p.f.t === 'url' || /^https?:\/\//.test(p.v)}<a class="row-link" href={p.v} target="_blank" rel="noopener noreferrer">{p.v.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>
			{:else if i === 0 && !entry.name}<strong>{p.v}</strong>
			{:else}<span class="muted">{p.v}</span>{/if}
		{/each}
	</span>
{/snippet}

{#snippet values(fields: Field[], entry: Data)}
	<dl class="kv">
		{#each fields as f}
			{@const val = entry[f.k]}
			{#if f.t === 'member' || f.t === 'team'}{#if entry.name}<dt>{f.label}</dt><dd>{String(entry.name)}</dd>{/if}
			{:else if f.t === 'list' && Array.isArray(val) && val.length}<dt>{f.label}</dt><dd><ul class="rows">{#each val as item}<li>{@render inline(f.fields, item)}</li>{/each}</ul></dd>
			{:else if f.t === 'group' && val && typeof val === 'object'}<dt>{f.label}</dt><dd>{@render values(f.fields, val as Data)}</dd>
			{:else if f.t === 'strings' && Array.isArray(val) && val.length}<dt>{f.label}</dt><dd><ul class="rows">{#each val as line}<li><Markdown text={fillLive(String(line), live)} /></li>{/each}</ul></dd>
			{:else if val !== '' && (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')}
				<dt>{f.label}</dt><dd>{#if typeof val === 'string' && (f.t === 'long' || f.t === 'rich')}<Markdown text={fillLive(val, live)} />{:else if f.t === 'url' && publicLink(val)}<a href={publicLink(val)} target="_blank" rel="noopener noreferrer">{fillLive(String(val), live)}</a>{:else if typeof val === 'boolean'}{val ? 'Yes' : 'No'}{:else}{fillLive(String(val), live)}{/if}</dd>
			{/if}
		{/each}
	</dl>
{/snippet}

{#if teamWebsite && (teamWebsite.exists || teamWebsite.editor)}
	<section class={embedded ? 'topic-field topic-embedded' : 'card topic-field'} id="team-website">
		<header>
			<div class="field-title-row">
				<h2>Team summary</h2>
				{#if teamWebsite.exists && teamWebsite.display}<a class="web-badge" href={publicUrl} target="_blank" rel="noopener noreferrer">On website ↗</a>{/if}
			</div>
			{#if teamWebsite.editor && !editing}
				<div class="controls">
					{#if canSeeHistory}<a class="hint" href="/site/teams?history=1">History</a>{/if}
					<a class="btn small" href="{here}?field=team-website#team-website">{teamWebsite.exists ? 'Edit' : 'Publish'}</a>
				</div>
			{/if}
		</header>
		{#if editing && teamWebsite.editor && teamFormData}
			<form method="post" action="{here}?/teamWebsite" class="stack" use:siteForm onsubmit={guard}>
				<input type="hidden" name="data" /><input type="hidden" name="base" value={teamWebsite.editor.base} />
				{#if teamResult?.errors.length}<ul class="err" role="alert">{#each teamResult.errors as r}<li>{r}</li>{/each}</ul>{/if}
				{#if teamResult?.staleShown}<p role="alert">Changed while you were editing. Save again to overwrite.</p><input type="hidden" name="force" value="1" />{/if}
				<div data-site-root class="stack">
					<SiteFields {live} fields={teamWebsite.fields} data={teamFormData} teams={[]} board={[]} />
					{#if teamWebsite.editor.canEditShared && teamWebsite.sharedFields.length && teamFormData.shared}
						<details class="disclose sub" open={!!teamResult?.errors.some((e) => e.startsWith('Shared Teams page'))}>
							<summary>Shared Teams page copy</summary>
							<div class="stack" data-obj data-k="shared"><SiteFields {live} fields={teamWebsite.sharedFields} data={teamFormData.shared} teams={[]} board={[]} /></div>
						</details>
					{/if}
				</div>
				<label class="field"><span class="label">Change note</span><input name="note" data-note maxlength="200" value={teamResult?.note ?? ''} /></label>
				<div class="row">
					<button class="btn primary">{teamWebsite.exists ? 'Save to website' : 'Add to website'}</button>
					{#if !open}<a class="btn" href="{here}#team-website">Cancel</a>{/if}
				</div>
			</form>
			{#if teamWebsite.editor.canRemove}
				<form method="post" action="{here}?/teamWebsite" class="sub" onsubmit={(e) => { if (!confirm(`Remove ${teamWebsite.teamName} from the public website?`)) e.preventDefault(); }}>
					<input type="hidden" name="base" value={teamWebsite.editor.base} /><input type="hidden" name="remove" value="1" />
					<button class="btn small danger">Remove from website</button>
				</form>
			{/if}
		{:else if teamWebsite.exists && teamWebsite.display}
			<dl class="kv">
				{#if teamWebsite.display.line}<dt>Description</dt><dd>{teamWebsite.display.line}</dd>{/if}
				{#if teamWebsite.display.goals.length}<dt>{teamWebsite.goalsLabel}</dt><dd><ul class="rows">{#each teamWebsite.display.goals as g}<li>{g}</li>{/each}</ul></dd>{/if}
				{#if teamWebsite.display.code.length}
					<dt>{teamWebsite.codeLabel}</dt>
					<dd>{#each teamWebsite.display.code as f, i}{#if i > 0}, {/if}{#if codeHref(f)}<a href={codeHref(f)} target="_blank" rel="noopener noreferrer">{codeLabel(f)} ↗</a>{:else}<code>{f}</code>{/if}{/each}</dd>
				{/if}
				{#if peopleLine}<dt>People</dt><dd>{peopleLine} · <a href="/teams/{teamWebsite.teamId}?tab=members">Roster</a></dd>{/if}
			</dl>
		{/if}
	</section>
{:else if field && section}
	<section class={embedded ? 'topic-field topic-embedded' : 'card topic-field'} id={section.key}>
		<header>
			<div class="field-title-row">
				<h2>{section.key === 'reasons' ? fillLive(String(field.display.heading || section.title), live) : section.title}</h2>
				<a class="web-badge" href={publicUrl} target="_blank" rel="noopener noreferrer">On website ↗</a>
			</div>
			{#if field.editor && !editing}
				<div class="controls">
					<a class="hint" href="/site/{section.key}?history=1">History</a>
					<a class="btn small" href="{here}?field={section.key}#{section.key}">Edit</a>
				</div>
			{/if}
		</header>
		{#if editing && field.editor}
			<form method="post" action={action ?? `${here}?/publicFields`} class="stack" data-native-submit use:siteForm onsubmit={guard}>
				<input type="hidden" name="data" /><input type="hidden" name="base" value={field.editor.base} /><input type="hidden" name="section" value={section.key} />
				{#if result?.errors.length}<ul>{#each result.errors as reason}<li>{reason}</li>{/each}</ul>{/if}
				{#if result?.staleShown}<p>Changed while you were editing. Review the <a href="{here}#{section.key}">current version</a>.</p>{/if}
				<div data-site-root class="stack"><SiteFields {live} listSection={section.key} fields={editableFields} data={result?.data ?? field.editor.data} teams={field.editor.teams} board={field.editor.board} /></div>
				<label class="field"><span class="label">Change note</span><input name="note" maxlength="200" value={result?.note ?? ''} /></label>
				<div><button class="btn primary">Save to website</button>{#if !open} <a class="btn" href="{here}#{section.key}">Cancel</a>{/if}</div>
			</form>
		{:else if section.key === 'teams'}
			{@render values(editableFields, field.display)}
			{#if field.teamLinks?.length}
				<div class="team-dir">
					<h3>Teams</h3>
					<ul class="entries">
						{#each field.teamLinks as t (t.teamId)}
							<li>
								<div><strong>{#if t.slug}<a href="/handbook/{t.slug}#team-website">{t.name}</a>{:else}{t.name}{/if}</strong>{#if t.line}<p class="muted" style="margin:.2rem 0 0">{t.line}</p>{/if}</div>
								{#if t.slug}<a class="btn small" href="/handbook/{t.slug}?field=team-website#team-website">Edit</a>{/if}
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		{:else if section.key === 'stats' || section.key === 'reasons'}
			<ul class="entries">
				{#each rows as row}
					<li>
						<div>
							{#if section.key === 'stats'}<strong>{row.approx ? '≈ ' : ''}{Number(row.n).toLocaleString('en-US')}</strong> {row.label}
							{:else}<h3>{fillLive(String(row.title), live)}</h3><Markdown text={fillLive(String(row.body), live)} />{#if publicLink(row.linkHref)}<a href={publicLink(row.linkHref)}>{row.linkLabel || row.linkHref}</a>{/if}{/if}
						</div>
					</li>
				{/each}
			</ul>
		{:else}
			{@render values(section.fields, field.display)}
		{/if}
	</section>
{/if}

<style>
	.topic-field { max-width: 46rem; margin-top: 1rem; overflow-wrap: anywhere; }
	.topic-embedded { max-width: none; margin-top: 1.5rem; padding-top: 1.35rem; border-top: 1px solid var(--line); }
	.topic-embedded:first-child { margin-top: 0; padding-top: 0; border-top: 0; }
	header, .controls, .entries li, .field-title-row, .row { display: flex; align-items: center; gap: .6rem; }
	header, .entries li { justify-content: space-between; }
	header, .field-title-row, .row { flex-wrap: wrap; }
	h2, h3 { margin: 0; }
	.topic-embedded h2 { font-size: 1.12rem; }
	.web-badge { display: inline-flex; align-items: center; height: 22px; padding: 0 9px; border-radius: 999px; background: color-mix(in srgb,var(--good) 14%,var(--surface-2)); border: 1px solid color-mix(in srgb,var(--good) 32%,var(--line)); color: var(--good); font-size: 11.5px; font-weight: 600; text-decoration: none; white-space: nowrap; }
	.entries, .rows { list-style: none; padding: 0; margin: 0; }
	.entries li { padding: .8rem 0; border-top: 1px solid var(--line); align-items: start; }
	.entries li > div { min-width: 0; }
	dl.kv { display: grid; grid-template-columns: minmax(8rem,12rem) minmax(0,1fr); margin: .8rem 0 0; }
	dl.kv > dt, dl.kv > dd { padding: .55rem 0; border-top: 1px solid var(--line); }
	dl.kv > dt:first-of-type, dl.kv > dt:first-of-type + dd { border-top: 0; }
	dl.kv > dt { font-weight: 600; color: var(--muted); font-size: .92rem; padding-right: 1rem; }
	dl.kv > dd { margin: 0; white-space: pre-line; min-width: 0; }
	dl.kv > dd :global(p), dl.kv dl.kv { margin: 0; }
	.rows { display: grid; gap: .35rem; }
	.row-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: .15rem .75rem; }
	.row-link { color: var(--muted); }
	.team-dir { margin-top: 1.2rem; padding-top: 1rem; border-top: 1px solid var(--line); }
	.sub { margin-top: .75rem; padding-top: .75rem; border-top: 1px solid var(--line); }
	.err { color: var(--danger,#e05252); margin: 0; padding-left: 1.25rem; }
	@media (max-width: 640px) { dl.kv { grid-template-columns: minmax(0,1fr); } dl.kv > dd { border-top: 0; padding-top: 0; } }
</style>
