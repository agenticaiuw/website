<script lang="ts">
	import { onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import { deserialize } from '$app/forms';
	import { page } from '$app/state';
	import { surveyPath } from '$lib/ui';
	import Backlinks from '$lib/components/Backlinks.svelte';
	import CommitHistory from '$lib/components/CommitHistory.svelte';
	import Field from '$lib/components/Field.svelte';
	import KbLayoutEditor from '$lib/components/KbLayoutEditor.svelte';
	import KnowledgeFields from '$lib/components/KnowledgeFields.svelte';
	import KnowledgeSocial from '$lib/components/KnowledgeSocial.svelte';
	import Markdown from '$lib/components/Markdown.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { formatTimestamp } from '$lib/dates';
	import { fillLive } from '$lib/site';
	import { isExec } from '$lib/perm';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const p = $derived(data.page);
	const shown = $derived(data.shown);
	const here = $derived(`/handbook/${p.slug}`);
	const canEdit = $derived(data.editable && !data.old);
	const exec = $derived(isExec(data.viewer));
	const canEditSettings = $derived(exec && !data.old && !!data.structure);
	const hasBlocks = $derived(data.fields.length > 0 || !!data.teamWebsite);
	const editingText = $derived(canEdit && (page.url.searchParams.has('edit') || !!form?.duplicate));
	const editingLayout = $derived(canEditSettings && (page.url.searchParams.has('layout') || !!form?.layoutErrors));
	const editing = $derived(editingText || editingLayout);
	const t = $derived(data.terminology);

	let draft = $state<string | null>(null);
	let latestBaseId = $state(0);
	let lastSavedBody = $state('');
	let autosaveState = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
	let autosaveError = $state('');
	let autosaveDuplicate = $state<{ fact: string; href: string; title: string } | null>(null);
	let restoredNotice = $state(false);
	let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
	let inFlight = false;
	const storageKey = $derived(`hub_kb_draft:${p.id}`);

	const storage = (fn: () => string | null | void) => {
		if (!browser) return null;
		try { return fn() ?? null; } catch { return null; }
	};

	$effect(() => {
		const key = `hub_kb_draft:${p.id}`;
		latestBaseId = data.latestId ?? 0;
		lastSavedBody = data.latestBody;
		autosaveState = 'idle';
		autosaveError = '';
		autosaveDuplicate = null;
		restoredNotice = false;
		const raw = storage(() => localStorage.getItem(key));
		const saved = raw ? (JSON.parse(raw) as { body?: string }) : null;
		if (typeof saved?.body === 'string' && saved.body.trim() !== data.latestBody.trim()) {
			draft = saved.body;
			restoredNotice = true;
		} else {
			draft = null;
			if (raw) storage(() => { localStorage.removeItem(key); });
		}
	});

	const currentText = $derived(draft ?? form?.draft ?? data.latestBody);
	const textDirty = $derived(currentText.replace(/\r\n/g, '\n').trim() !== lastSavedBody.replace(/\r\n/g, '\n').trim());

	async function runAutosave(keepalive = false) {
		if (!browser || !editing || !canEdit) return;
		if (!textDirty) { storage(() => { localStorage.removeItem(storageKey); }); return; }
		if (inFlight && !keepalive) return;
		inFlight = true;
		autosaveState = 'saving';
		autosaveError = '';
		autosaveDuplicate = null;
		try {
			const res = await fetch(`${here}?/autosave`, {
				method: 'POST',
				body: new URLSearchParams({ body: currentText, base: String(latestBaseId) }),
				headers: { accept: 'application/json' },
				keepalive
			});
			const parsed = deserialize(await res.text());
			const payload = (parsed.type === 'success' || parsed.type === 'failure' ? parsed.data : null) as
				| { ok?: boolean; latestId?: number; error?: string; duplicate?: { fact: string; href: string; title: string } }
				| null;
			if (parsed.type === 'success' && payload?.ok) {
				if (typeof payload.latestId === 'number') latestBaseId = payload.latestId;
				lastSavedBody = currentText;
				autosaveState = 'saved';
				restoredNotice = false;
				storage(() => { localStorage.removeItem(storageKey); });
			} else if (payload?.duplicate) {
				autosaveState = 'error';
				autosaveDuplicate = payload.duplicate;
			} else {
				autosaveState = 'error';
				autosaveError = payload?.error === 'stale' ? 'Someone else updated this page. Copy your draft or reload.' : 'Autosave failed — click Save text.';
			}
		} catch {
			autosaveState = 'error';
			autosaveError = 'Offline — draft backed up locally.';
		} finally {
			inFlight = false;
		}
	}

	function onTextInput(value: string) {
		draft = value;
		autosaveState = 'idle';
		autosaveError = '';
		autosaveDuplicate = null;
		storage(() => { localStorage.setItem(storageKey, JSON.stringify({ body: value, base: latestBaseId, at: Date.now() })); });
		if (autosaveTimer) clearTimeout(autosaveTimer);
		autosaveTimer = setTimeout(() => void runAutosave(false), 1200);
	}

	$effect(() => {
		if (!browser || !editing || !canEdit) return;
		const flush = () => {
			if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
			if (textDirty) void runAutosave(true);
		};
		const onVis = () => { if (document.hidden) flush(); };
		window.addEventListener('pagehide', flush);
		document.addEventListener('visibilitychange', onVis);
		return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', onVis); };
	});

	onDestroy(() => { if (autosaveTimer) clearTimeout(autosaveTimer); });
	const confirmDiscard = () => { if (textDirty) void runAutosave(true); };
</script>

<div class="kb-crumb">
	{#if data.team}<a class="hint" href="/teams/{data.team.id}">← {data.team.name}</a><span class="hint" aria-hidden="true">·</span>{/if}
	<a class="hint" href="/handbook">{data.team ? t.hubLabel : `← ${t.hubLabel}`}</a>
</div>

<PageHead eyebrow={p.area} title={p.title}>
	{#snippet sub()}
		{#if p.audience === 'execs'}Execs only · {/if}{#if data.team}<a href="/teams/{data.team.id}">{data.team.name}</a> · {/if}{#if shown}{shown.name ?? 'Someone'}, {formatTimestamp(shown.edited_at, data.zone)}{/if}
	{/snippet}
	{#snippet actions()}
		{#if editing}
			<a class="btn ghost" href={here} onclick={confirmDiscard}>Cancel</a>
		{:else}
			{#if data.team && !data.old}<a class="btn" href="/teams/{data.team.id}/document.md" download data-sveltekit-reload>Download .md</a>{/if}
			{#if canEditSettings}<a class="btn ghost" href="{here}?layout">Settings</a>{/if}
			{#if canEdit && !hasBlocks}<a class="btn primary" href="{here}?edit">Edit</a>{/if}
		{/if}
	{/snippet}
</PageHead>

{#if data.old}<p class="card handbook-old">Older version. <a href={here}>Current {t.pageLabel.toLowerCase()}</a></p>{/if}

{#snippet blocks(open: boolean, embedded: boolean)}
	{#if data.teamWebsite}<KnowledgeFields teamWebsite={data.teamWebsite} {here} live={data.live} canSeeHistory={data.canSeeWebsiteHistory} teamResult={form?.teamWebsite ?? null} {open} {embedded} guard={open ? confirmDiscard : undefined} />{/if}
	{#each data.fields as field (field.section.key)}<KnowledgeFields {field} {here} live={data.live} result={form?.sectionKey === field.section.key ? form : null} {open} {embedded} guard={open ? confirmDiscard : undefined} />{/each}
{/snippet}

{#if editingLayout && canEditSettings && data.structure}
	<div class="kb-edit">
		<div class="card"><KbLayoutEditor doc={data.structure} pageId={p.id} base={data.structureBase} action="{here}?/layout" errors={form?.layoutErrors ?? []} draft={form?.layoutDraft ?? null} draftNote={form?.layoutNote ?? ''} /></div>
		{#if data.team && canEdit}
			<form method="post" action="/teams/{data.team.id}?/profile" class="card kb-team-links">
				<input type="hidden" name="back" value={here} />
				<h2>Team links</h2>
				<div class="form-grid">
					<Field label="Discord"><input type="url" name="discord" value={data.team.discord_url ?? ''} maxlength={2048} placeholder="https://discord.gg/…" /></Field>
					<Field label="GitHub"><input type="url" name="github" value={data.team.github_url ?? ''} maxlength={2048} placeholder="https://github.com/…" /></Field>
					{#if data.teamHasBoardBookings}<input type="hidden" name="cal" value={data.team.cal_url ?? ''} />{:else}<Field label="Booking link"><input type="url" name="cal" value={data.team.cal_url ?? ''} maxlength={2048} placeholder="https://cal.com/…" /></Field>{/if}
					<div class="wide"><button class="btn small primary">Save links</button></div>
				</div>
			</form>
		{/if}
		{#if exec && !data.old && !data.fields.length && !data.team}
			<form method="post" action="{here}?/remove" class="kb-more" onsubmit={(e) => { if (!confirm(`Remove “${p.title}”?`)) e.preventDefault(); }}>
				<button class="btn small danger">Remove {t.pageLabel.toLowerCase()}</button>
			</form>
		{/if}
	</div>
{:else if editingText}
	<div class="kb-edit">
		<form id="kb-doc-form" method="post" action="{here}?/save" class="handbook-editor" onsubmit={() => { if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; } storage(() => { localStorage.removeItem(storageKey); }); }}>
			<input type="hidden" name="base" value={String(latestBaseId)} />
			<div class="card stack">
				{#if form?.duplicate || autosaveDuplicate}
					{@const dup = form?.duplicate ?? autosaveDuplicate}
					<p role="alert">“{dup?.fact}” already appears in <a href={dup?.href}>{dup?.title}</a>. Link to that source here.</p>
				{/if}
				{#if autosaveError}<p role="alert">{autosaveError}</p>{/if}
				{#if restoredNotice}<p class="hint">Restored unsaved draft from this browser.</p>{/if}
				{#if p.slug === 'what-we-are'}<div><a class="web-badge" href="https://agenticaiuw.com/#who-heading" target="_blank" rel="noopener noreferrer">On website ↗</a></div>{/if}
				<Field label={data.team ? `${data.team.name} document (.md)` : 'Markdown'}>
					<textarea name="body" maxlength={100000} value={currentText} oninput={(e) => onTextInput(e.currentTarget.value)}></textarea>
				</Field>
				<Field label="Change note"><input name="note" maxlength={200} /></Field>
				<div class="row">
					<button class="btn primary">Save</button>
					{#if autosaveState === 'saving'}<span class="hint">Saving…</span>
					{:else if autosaveState === 'saved'}<span class="hint">Saved</span>
					{:else if textDirty}<span class="hint">Unsaved…</span>{/if}
				</div>
			</div>
			<article class="card handbook" aria-label="Preview"><Markdown text={fillLive(currentText, data.live)} empty="Nothing here yet." /></article>
		</form>
	</div>
{:else if shown?.body.trim() || data.team || data.fields.length || data.teamWebsite || !data.social}
	<article class="card handbook">
		{@render blocks(false, true)}
		{#if shown?.body.trim() || data.team || (!data.fields.length && !data.teamWebsite)}
			<section class="kb-prose-section" class:has-top-blocks={hasBlocks} id="doc">
				{#if hasBlocks || p.slug === 'what-we-are'}
					<header class="kb-prose-head">
						<div class="kb-prose-title-row">
							<h2>{data.team ? `${data.team.name} document` : p.title}</h2>
							{#if p.slug === 'what-we-are'}<a class="web-badge" href="https://agenticaiuw.com/#who-heading" target="_blank" rel="noopener noreferrer">On website ↗</a>{/if}
						</div>
						{#if canEdit}<a class="btn small" href="{here}?edit#doc">Edit</a>{/if}
					</header>
				{/if}
				{#if shown?.body.trim()}<Markdown text={fillLive(shown.body, data.live)} />
				{:else}<p class="muted">{data.team ? 'No team document yet.' : 'Nothing here yet.'}</p>{/if}
			</section>
		{/if}
	</article>
{/if}

{#if data.clubNeedsSurvey && !editing}
	<section class="card kb-forms">
		<h2 class="section-title">Forms</h2>
		<div class="kb-form-row">
			<a href={surveyPath}>{data.clubNeedsSurvey.title}</a>
			{#if data.clubNeedsSurvey.responseCount !== null}<span class="hint">{data.clubNeedsSurvey.responseCount} responses</span>{/if}
		</div>
	</section>
{/if}
{#if data.social && !editing}<KnowledgeSocial data={data.social} />{/if}
{#if !editing}<Backlinks items={data.backlinks} />{/if}
{#if data.commits.length && !editing}<CommitHistory commits={data.commits} zone={data.zone} {here} currentId={shown?.id ?? null} latestId={data.latestId} />{/if}

<style>
	.kb-crumb, .kb-prose-title-row, .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.kb-team-links, .kb-forms, .kb-more { margin-top: 16px; max-width: 46rem; }
	.kb-team-links { display: grid; gap: 12px; }
	.kb-edit :global(.topic-field), .kb-edit .kb-team-links { max-width: none; }
	.kb-team-links h2, .kb-prose-head h2 { margin: 0; font-size: 1.12rem; }
	.kb-form-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
	.kb-form-row a { font-weight: 600; }
	.kb-prose-section.has-top-blocks { margin-top: 1.5rem; padding-top: 1.35rem; border-top: 1px solid var(--line); }
	.kb-prose-head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; margin-bottom: 0.9rem; }
	.web-badge { display: inline-flex; align-items: center; height: 22px; padding: 0 9px; border-radius: 999px; background: color-mix(in srgb, var(--good) 14%, var(--surface-2)); border: 1px solid color-mix(in srgb, var(--good) 32%, var(--line)); color: var(--good); font-size: 11.5px; font-weight: 600; text-decoration: none; white-space: nowrap; }
</style>
