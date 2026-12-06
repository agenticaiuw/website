<script lang="ts">
	import { onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import { page } from '$app/state';
	import { surveyPath } from '$lib/club-needs';
	import Backlinks from '$lib/components/Backlinks.svelte';
	import CommitHistory from '$lib/components/CommitHistory.svelte';
	import Empty from '$lib/components/Empty.svelte';
	import Field from '$lib/components/Field.svelte';
	import KbPageLayoutEditor from '$lib/components/KbPageLayoutEditor.svelte';
	import KnowledgeFields from '$lib/components/KnowledgeFields.svelte';
	import KnowledgeSocial from '$lib/components/KnowledgeSocial.svelte';
	import Markdown from '$lib/components/Markdown.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import SignHint from '$lib/components/SignHint.svelte';
	import TeamWebsiteCard from '$lib/components/TeamWebsiteCard.svelte';
	import { formatTimestamp } from '$lib/dates';
	import { fillLive, LIVE_TOKENS } from '$lib/live';
	import { signedCommit } from '$lib/passkey-client';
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
	// What's typed so far, with instant localStorage backup + debounced server autosave so edits are never lost.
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

	function readLocalDraft(key: string): { body: string; base: number } | null {
		if (!browser) return null;
		try {
			const raw = localStorage.getItem(key);
			if (!raw) return null;
			const parsed = JSON.parse(raw) as { body?: unknown; base?: unknown };
			if (typeof parsed.body === 'string') return { body: parsed.body, base: Number(parsed.base ?? 0) };
		} catch {
			// ignore storage errors
		}
		return null;
	}

	function writeLocalDraft(key: string, body: string, base: number) {
		if (!browser) return;
		try {
			localStorage.setItem(key, JSON.stringify({ body, base, at: Date.now() }));
		} catch {
			// ignore quota errors
		}
	}

	function clearLocalDraft(key: string) {
		if (!browser) return;
		try {
			localStorage.removeItem(key);
		} catch {
			// ignore
		}
	}

	$effect(() => {
		const id = p.id;
		const serverId = data.latestId ?? 0;
		const serverBody = data.latestBody;
		latestBaseId = serverId;
		lastSavedBody = serverBody;
		autosaveState = 'idle';
		autosaveError = '';
		autosaveDuplicate = null;
		restoredNotice = false;

		const saved = readLocalDraft(`hub_kb_draft:${id}`);
		if (saved && saved.body.trim() !== serverBody.trim()) {
			draft = saved.body;
			restoredNotice = true;
		} else {
			draft = null;
			if (saved) clearLocalDraft(`hub_kb_draft:${id}`);
		}
	});

	const currentText = $derived(draft ?? form?.draft ?? data.latestBody);
	const textDirty = $derived(currentText.replace(/\r\n/g, '\n').trim() !== lastSavedBody.replace(/\r\n/g, '\n').trim());

	async function runAutosave(keepalive = false) {
		if (!browser || !editing || !canEdit) return;
		const text = currentText.replace(/\r\n/g, '\n').trim();
		if (text === lastSavedBody.replace(/\r\n/g, '\n').trim()) {
			clearLocalDraft(storageKey);
			return;
		}
		if (inFlight && !keepalive) return;
		inFlight = true;
		autosaveState = 'saving';
		autosaveError = '';
		autosaveDuplicate = null;
		try {
			const res = await fetch(`${here}/autosave`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ body: currentText, base: latestBaseId }),
				keepalive
			});
			const payload = (await res.json().catch(() => null)) as {
				ok?: boolean;
				latestId?: number;
				error?: string;
				duplicate?: { fact: string; href: string; title: string };
			} | null;
			if (res.ok && payload?.ok) {
				if (typeof payload.latestId === 'number') latestBaseId = payload.latestId;
				lastSavedBody = currentText;
				autosaveState = 'saved';
				restoredNotice = false;
				clearLocalDraft(storageKey);
			} else if (payload?.duplicate) {
				autosaveState = 'error';
				autosaveDuplicate = payload.duplicate;
			} else if (payload?.error === 'stale') {
				autosaveState = 'error';
				autosaveError = 'Someone else updated this page. Your draft is preserved locally — copy it or reload before saving.';
			} else {
				autosaveState = 'error';
				autosaveError = 'Autosave failed — your draft is backed up locally. Try clicking Save text.';
			}
		} catch {
			autosaveState = 'error';
			autosaveError = 'Offline — your draft is backed up locally and will stay here.';
		} finally {
			inFlight = false;
		}
	}

	function onTextInput(value: string) {
		draft = value;
		autosaveState = 'idle';
		autosaveError = '';
		autosaveDuplicate = null;
		writeLocalDraft(storageKey, value, latestBaseId);
		if (autosaveTimer) clearTimeout(autosaveTimer);
		autosaveTimer = setTimeout(() => {
			void runAutosave(false);
		}, 1200);
	}

	$effect(() => {
		if (!browser || !editing || !canEdit) return;
		const flush = () => {
			if (autosaveTimer) {
				clearTimeout(autosaveTimer);
				autosaveTimer = null;
			}
			if (textDirty) void runAutosave(true);
		};
		const onVis = () => {
			if (document.hidden) flush();
		};
		window.addEventListener('pagehide', flush);
		document.addEventListener('visibilitychange', onVis);
		return () => {
			window.removeEventListener('pagehide', flush);
			document.removeEventListener('visibilitychange', onVis);
		};
	});

	onDestroy(() => {
		if (autosaveTimer) clearTimeout(autosaveTimer);
	});

	function confirmDiscard(e: Event) {
		if (textDirty) {
			void runAutosave(true);
		}
	}
</script>

<div class="kb-crumb">
	{#if data.team}<a class="hint" href="/teams/{data.team.id}">← {data.team.name}</a><span class="hint" aria-hidden="true">·</span>{/if}
	<a class="hint" href="/handbook">{data.team ? t.hubLabel : `← ${t.hubLabel}`}</a>
</div>

<PageHead eyebrow={p.area} title={p.title}>
	{#snippet sub()}
		{#if p.audience === 'execs'}Execs only.{' '}{/if}{#if data.team}This is the <a href="/teams/{data.team.id}">{data.team.name}</a> team's page.{' '}{/if}{#if shown}Last changed by {shown.name ??
				'someone'}, {formatTimestamp(shown.edited_at, data.zone)}.{/if}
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

{#if data.old}
	<p class="card handbook-old">This is an older version. <a href={here}>See the current {t.pageLabel.toLowerCase()}</a>.</p>
{/if}

{#snippet textEditor(folded: boolean)}
	<form
		id="kb-doc-form"
		method="post"
		action="{here}?/save"
		class="handbook-editor"
		use:signedCommit={{ kind: 'page', pageId: p.id, hasPasskey: !!data.hasPasskey }}
		onsubmit={() => {
			if (autosaveTimer) {
				clearTimeout(autosaveTimer);
				autosaveTimer = null;
			}
			clearLocalDraft(storageKey);
		}}
	>
		<input type="hidden" name="base" value={String(latestBaseId)} />
		<div class={folded ? 'stack' : 'card stack'}>
			{#if form?.duplicate || autosaveDuplicate}
				{@const dup = form?.duplicate ?? autosaveDuplicate}
				<p role="alert">“{dup?.fact}” already appears in <a href={dup?.href}>{dup?.title}</a>. Link to that source here.</p>
			{/if}
			{#if autosaveError}<p role="alert">{autosaveError}</p>{/if}
			{#if restoredNotice}<p class="hint">Restored your unsaved draft from this browser.</p>{/if}
			{#if p.slug === 'what-we-are'}
				<div><a class="web-badge" href="https://agenticaiuw.com/#who-heading" target="_blank" rel="noopener noreferrer">On website ↗</a></div>
			{/if}
			<Field label={data.team ? `${data.team.name} document (.md)` : 'Page text (Markdown)'} hint="# Heading, - bullet, **bold**, [link](https://…)">
				<textarea placeholder={data.team ? `Write ${data.team.name}’s official team doc in Markdown — architecture, workflows, onboarding, and team notes.` : undefined} name="body" maxlength={100000} value={currentText} oninput={(e) => onTextInput(e.currentTarget.value)}></textarea>
			</Field>
			<Field label="Change note (optional)"><input name="note" maxlength={200} /></Field>
			<div class="row" style="align-items: center;">
				<button class="btn primary">Save text</button>
				{#if autosaveState === 'saving'}
					<span class="hint">Saving…</span>
				{:else if autosaveState === 'saved'}
					<span class="hint">Saved automatically</span>
				{:else if textDirty}
					<span class="hint">Autosaves as you type…</span>
				{/if}
			</div>
			<SignHint />
			<details class="disclose site-tokens">
				<summary>Placeholders</summary>
				<p class="hint">Type one instead of copying a fact kept somewhere else; it shows the current value from where it’s kept.</p>
				<dl>
					{#each LIVE_TOKENS as [t, d]}
						<dt><code>{t}</code></dt>
						<dd>{d}</dd>
					{/each}
				</dl>
			</details>
		</div>
		<article class="card handbook" aria-label="Preview">
			<Markdown text={fillLive(currentText, data.live)} empty="Nothing here yet." />
		</article>
	</form>
{/snippet}

{#snippet blocks(open: boolean, embedded: boolean)}
	{#if data.teamWebsite}
		<TeamWebsiteCard entry={data.teamWebsite} {here} sources={data.sources} live={data.live} canSeeHistory={data.canSeeWebsiteHistory} result={form?.teamWebsite ?? null} {open} {embedded} guard={open ? confirmDiscard : undefined} />
	{/if}
	{#each data.fields as field (field.section.key)}
		<KnowledgeFields sources={data.sources} {field} {here} live={data.live} result={form?.sectionKey === field.section.key ? form : null} {open} {embedded} guard={open ? confirmDiscard : undefined} />
	{/each}
{/snippet}

{#if editingLayout && canEditSettings && data.structure}
	<div class="kb-edit">
		<div class="card">
			<KbPageLayoutEditor
				doc={data.structure}
				pageId={p.id}
				base={data.structureBase}
				hasPasskey={!!data.hasPasskey}
				action="{here}?/layout"
				errors={form?.layoutErrors ?? []}
				draft={form?.layoutDraft ?? null}
				draftNote={form?.layoutNote ?? ''}
			/>
		</div>
		{#if data.team && canEdit}
			<form method="post" action="/teams/{data.team.id}/profile" class="card kb-team-links">
				<input type="hidden" name="back" value={here} />
				<h2>Team links</h2>
				<div class="form-grid">
					<Field label="Discord"><input type="url" name="discord" value={data.team.discord_url ?? ''} maxlength={2048} placeholder="https://discord.gg/…" /></Field>
					<Field label="GitHub"><input type="url" name="github" value={data.team.github_url ?? ''} maxlength={2048} placeholder="https://github.com/…" /></Field>
					{#if data.teamHasBoardBookings}
						<input type="hidden" name="cal" value={data.team.cal_url ?? ''} />
					{:else}
						<Field label="Team booking link"><input type="url" name="cal" value={data.team.cal_url ?? ''} maxlength={2048} placeholder="https://cal.com/…" /></Field>
					{/if}
					<div class="wide"><button class="btn small primary">Save links</button></div>
				</div>
			</form>
		{/if}
		{#if exec && !data.old && !data.fields.length && !data.team}
			<form method="post" action="{here}?/remove" class="kb-more" onsubmit={(e) => { if (!confirm(`Remove “${p.title}”? You can put it back from the ${t.hubLabel} page.`)) e.preventDefault(); }}>
				<button class="btn small danger">Remove {t.pageLabel.toLowerCase()}</button>
			</form>
		{/if}
	</div>
{:else if editingText}
	<div class="kb-edit">
		{@render textEditor(false)}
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
							{#if p.slug === 'what-we-are'}
								<a class="web-badge" href="https://agenticaiuw.com/#who-heading" target="_blank" rel="noopener noreferrer">On website ↗</a>
							{/if}
						</div>
						{#if canEdit}
							<a class="btn small" href="{here}?edit#doc">Edit</a>
						{/if}
					</header>
				{/if}
				{#if shown?.body.trim()}
					<Markdown text={fillLive(shown.body, data.live)} />
				{:else if data.team}
					<Empty>No team document written yet.{#if canEdit} Use “Edit” above to write {data.team.name}’s official Markdown doc.{/if}</Empty>
				{:else}
					<Empty>Nothing here yet.</Empty>
				{/if}
			</section>
		{/if}
	</article>
{/if}

{#if data.clubNeedsSurvey && !editing}
	<section class="card kb-forms">
		<h2 class="section-title">Forms</h2>
		<div class="kb-form-row">
			<a href={surveyPath}>{data.clubNeedsSurvey.title}</a>
			{#if data.clubNeedsSurvey.responseCount !== null}
				<span class="hint">{data.clubNeedsSurvey.responseCount} {data.clubNeedsSurvey.responseCount === 1 ? 'response' : 'responses'}</span>
			{/if}
		</div>
	</section>
{/if}
{#if data.social && !editing}<KnowledgeSocial data={data.social} />{/if}

{#if !editing}<Backlinks items={data.backlinks} />{/if}

{#if data.commits.length && !editing}
	<CommitHistory commits={data.commits} zone={data.zone} {here} currentId={shown?.id ?? null} latestId={data.latestId} />
{/if}

<style>
	.kb-crumb { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.kb-team-links { margin-top: 16px; max-width: 46rem; display: grid; gap: 12px; }
	/* While editing, every card is the full width of the page, so their edges line up with the text box and its preview. */
	.kb-edit :global(.topic-field), .kb-edit .kb-team-links { max-width: none; }
	.kb-team-links h2 { margin: 0; font-size: 18px; }
	.kb-forms { margin-top: 16px; max-width: 46rem; }
	.kb-form-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
	.kb-form-row a { font-weight: 600; }
	.kb-more { margin-top: 16px; max-width: 46rem; }
	.kb-prose-section.has-top-blocks { margin-top: 1.5rem; padding-top: 1.35rem; border-top: 1px solid var(--line); }
	.kb-prose-head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; margin-bottom: 0.9rem; }
	.kb-prose-title-row { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; }
	.kb-prose-head h2 { margin: 0; font-size: 1.12rem; }
	.web-badge { display: inline-flex; align-items: center; height: 22px; padding: 0 9px; border-radius: 999px; background: color-mix(in srgb, var(--good) 14%, var(--surface-2)); border: 1px solid color-mix(in srgb, var(--good) 32%, var(--line)); color: var(--good); font-size: 11.5px; font-weight: 600; text-decoration: none; white-space: nowrap; }
	.web-badge:hover { background: color-mix(in srgb, var(--good) 22%, var(--surface-2)); text-decoration: none; }
	.row { display: flex; gap: 8px; flex-wrap: wrap; }
</style>
