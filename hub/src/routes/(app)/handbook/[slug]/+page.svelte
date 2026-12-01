<script lang="ts">
	import { page } from '$app/state';
	import { surveyPath } from '$lib/club-needs';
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
	// The page has one Edit button. It opens everything the person may change: the text, and the page's website blocks.
	const canEditBlocks = $derived(!data.old && (data.fields.some((f) => !!f.editor) || !!data.teamWebsite?.editor));
	const editing = $derived(
		(canEdit || canEditSettings || canEditBlocks) &&
			(page.url.searchParams.has('edit') || page.url.searchParams.has('layout') || !!form?.duplicate || !!form?.layoutErrors)
	);
	const t = $derived(data.terminology);
	// What's typed so far, for the preview beside the text.
	let draft = $state<string | null>(null);
	$effect(() => {
		p.id;
		data.latestId;
		draft = null;
	});
	const currentText = $derived(draft ?? form?.draft ?? data.latestBody);
	const textDirty = $derived(draft !== null && draft !== data.latestBody);
	function confirmDiscard(e: Event) {
		if (textDirty && !confirm('Discard unsaved text changes?')) e.preventDefault();
	}
	// A page that is only website blocks keeps its empty text box folded away, so Edit opens what the page shows.
	const textFirst = $derived(!!currentText.trim() || data.fields.length === 0);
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
			{#if canEdit || canEditSettings || canEditBlocks}<a class="btn primary" href="{here}?edit">Edit</a>{/if}
		{/if}
	{/snippet}
</PageHead>

{#if data.old}
	<p class="card handbook-old">This is an older version. <a href={here}>See the current {t.pageLabel.toLowerCase()}</a>.</p>
{/if}

{#snippet textEditor(folded: boolean)}
	<form id="kb-doc-form" method="post" action="{here}?/save" class="handbook-editor" use:signedCommit={{ kind: 'page', pageId: p.id, hasPasskey: !!data.hasPasskey }}>
		<input type="hidden" name="base" value={String(data.latestId ?? 0)} />
		<div class={folded ? 'stack' : 'card stack'}>
			{#if form?.duplicate}<p role="alert">“{form.duplicate.fact}” already appears in <a href={form.duplicate.href}>{form.duplicate.title}</a>. Link to that source here.</p>{/if}
			<Field label={data.team ? `${data.team.name} document (.md)` : 'Page text (Markdown)'} hint="# Heading, - bullet, **bold**, [link](https://…)">
				<textarea placeholder={data.team ? `Write ${data.team.name}’s official team doc in Markdown — architecture, workflows, onboarding, and team notes.` : undefined} name="body" maxlength={100000} value={currentText} oninput={(e) => (draft = e.currentTarget.value)}></textarea>
			</Field>
			<Field label="Change note (optional)"><input name="note" maxlength={200} /></Field>
			<div class="row">
				<button class="btn primary">Save text</button>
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

{#snippet blocks(open: boolean)}
	{#if data.teamWebsite}
		<TeamWebsiteCard entry={data.teamWebsite} {here} sources={data.sources} canSeeHistory={data.canSeeWebsiteHistory} result={form?.teamWebsite ?? null} {open} guard={open ? confirmDiscard : undefined} />
	{/if}
	{#each data.fields as field (field.section.key)}
		<KnowledgeFields sources={data.sources} {field} {here} live={data.live} result={form?.sectionKey === field.section.key ? form : null} {open} guard={open ? confirmDiscard : undefined} />
	{/each}
{/snippet}

{#if editing}
	<div class="kb-edit">
	{#if canEdit && textFirst}{@render textEditor(false)}{/if}
	{@render blocks(true)}
	{#if canEdit && !textFirst}
		<details class="card disclose kb-fold">
			<summary>Page text (Markdown)</summary>
			{@render textEditor(true)}
		</details>
	{/if}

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

	{#if canEditSettings && data.structure}
		<details class="card disclose kb-fold" open={page.url.searchParams.has('layout') || !!form?.layoutErrors}>
			<summary>Page settings</summary>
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
		</details>
	{/if}

	{#if exec && !data.old && !data.fields.length && !data.team}
		<form method="post" action="{here}?/remove" class="kb-more" onsubmit={(e) => { if (!confirm(`Remove “${p.title}”? You can put it back from the ${t.hubLabel} page.`)) e.preventDefault(); }}>
			<button class="btn small danger">Remove {t.pageLabel.toLowerCase()}</button>
		</form>
	{/if}
	</div>
{:else if shown?.body.trim() || data.team || (!data.fields.length && !data.social)}
	<article class="card handbook">
		{#if shown?.body.trim()}
			<Markdown text={fillLive(shown.body, data.live)} />
		{:else if data.team}
			<Empty>No team document written yet.{#if canEdit} Use “Edit” above to write {data.team.name}’s official Markdown doc.{/if}</Empty>
		{:else}
			<Empty>Nothing here yet.</Empty>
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
{#if !editing}{@render blocks(false)}{/if}
{#if data.social && !editing}<KnowledgeSocial data={data.social} />{/if}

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
	.kb-fold { margin-top: 16px; }
	.row { display: flex; gap: 8px; flex-wrap: wrap; }
</style>
