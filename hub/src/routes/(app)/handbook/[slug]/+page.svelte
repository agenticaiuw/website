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
	const editing = $derived(
		(canEdit || canEditSettings) &&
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
	function confirmDiscard(e: MouseEvent) {
		if (textDirty && !confirm('Discard unsaved text changes?')) e.preventDefault();
	}
</script>

<div class="kb-crumb">
	{#if data.team}<a class="hint" href="/teams/{data.team.id}">← {data.team.name}</a><span class="hint" aria-hidden="true">·</span>{/if}
	<a class="hint" href="/handbook">{data.team ? t.hubLabel : `← ${t.hubLabel}`}</a>
</div>

<PageHead eyebrow={p.area} title={p.title}>
	{#snippet sub()}
		{#if p.audience === 'execs'}Execs only. {/if}{#if data.team}This is the <a href="/teams/{data.team.id}">{data.team.name}</a> team's page. {/if}{#if shown}Last changed by {shown.name ??
				'someone'}, {formatTimestamp(shown.edited_at, data.zone)}.{/if}
	{/snippet}
	{#snippet actions()}
		{#if data.team && !data.old}<a class="btn" href="/teams/{data.team.id}/document.md" download data-sveltekit-reload>Download .md</a>{/if}
		{#if editing}
			{#if canEdit}<button type="submit" form="kb-doc-form" class="btn primary">Save text</button>{/if}
			<a class="btn ghost" href={here} onclick={confirmDiscard}>Cancel</a>
		{:else if canEdit || canEditSettings}
			<a class="btn primary" href="{here}?edit">Edit</a>
		{/if}
	{/snippet}
</PageHead>

{#if data.old}
	<p class="card handbook-old">This is an older version. <a href={here}>See the current {t.pageLabel.toLowerCase()}</a>.</p>
{/if}

{#if editing}
	{#if canEdit}
		<form id="kb-doc-form" method="post" action="{here}?/save" class="handbook-editor" use:signedCommit={{ kind: 'page', pageId: p.id, hasPasskey: !!data.hasPasskey }}>
			<input type="hidden" name="base" value={String(data.latestId ?? 0)} />
			<div class="card stack">
				{#if form?.duplicate}<p role="alert">“{form.duplicate.fact}” already appears in <a href={form.duplicate.href}>{form.duplicate.title}</a>. Link to that source here.</p>{/if}
				<Field label={data.team ? `${data.team.name} document (.md)` : 'Page text (Markdown)'} hint="# Heading, - bullet, **bold**, [link](https://…)">
					<textarea placeholder={data.team ? `Write ${data.team.name}’s official team doc in Markdown — architecture, workflows, onboarding, and team notes.` : undefined} name="body" maxlength={100000} value={currentText} oninput={(e) => (draft = e.currentTarget.value)}></textarea>
				</Field>
				<Field label="Commit message" hint="Optional — recorded in the history with your name."><input name="note" maxlength={200} placeholder="e.g., Added sponsor outreach criteria" /></Field>
				<div class="row">
					<button class="btn primary">Save text</button>
					<a class="btn ghost" href={here} onclick={confirmDiscard}>Cancel</a>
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
	{/if}

	{#if exec && !data.old && !data.fields.length && !data.team}
		<form method="post" action="{here}?/remove" class="kb-more" onsubmit={(e) => { if (!confirm(`Remove “${p.title}”? You can put it back from the ${t.hubLabel} page.`)) e.preventDefault(); }}>
			<button class="btn small danger">Remove {t.pageLabel.toLowerCase()}</button>
		</form>
	{/if}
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
{#if data.teamWebsite}
	<TeamWebsiteCard entry={data.teamWebsite} {here} sources={data.sources} canSeeHistory={data.canSeeWebsiteHistory} result={form?.teamWebsite ?? null} />
{/if}
{#each data.fields as field (field.section.key)}
	<KnowledgeFields sources={data.sources} {field} {here} live={data.live} result={form?.sectionKey === field.section.key ? form : null} />
{/each}
{#if data.social && !editing}<KnowledgeSocial data={data.social} />{/if}

{#if data.commits.length && !editing}
	<CommitHistory commits={data.commits} zone={data.zone} {here} currentId={shown?.id ?? null} latestId={data.latestId} />
{/if}

<style>
	.kb-crumb { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.kb-team-links { margin-top: 16px; max-width: 46rem; display: grid; gap: 12px; }
	.kb-team-links h2 { margin: 0; font-size: 18px; }
	.kb-forms { margin-top: 16px; max-width: 46rem; }
	.kb-form-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
	.kb-form-row a { font-weight: 600; }
	.kb-more { margin-top: 16px; max-width: 46rem; }
	.row { display: flex; gap: 8px; flex-wrap: wrap; }
</style>
