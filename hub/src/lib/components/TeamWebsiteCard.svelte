<script lang="ts">
	import { page } from '$app/state';
	import { siteForm } from '$lib/actions.js';
	import type { Sources } from '$lib/knowledge-sources';
	import { SITE, type Edit } from '$lib/site';
	import type { TeamWebsiteEntry, TeamWebsiteShared } from '$lib/server/knowledge-public';
	import SiteFields from './SiteFields.svelte';

	type TeamWebsiteResult = {
		data: { k: string; line: string; goals: string[]; code: string[]; shared?: TeamWebsiteShared };
		errors: string[];
		note: string;
		stale?: Edit;
		staleShown: boolean;
	};

	let {
		entry,
		here,
		sources,
		canSeeHistory = false,
		result = null,
		open = false,
		guard
	}: {
		entry: TeamWebsiteEntry;
		here: string;
		sources: Sources;
		canSeeHistory?: boolean;
		result?: TeamWebsiteResult | null;
		/** The page is being edited, so this card's fields are open too. */
		open?: boolean;
		/** Can stop a save (unsaved text elsewhere on the page). */
		guard?: (e: Event) => void;
	} = $props();

	const editing = $derived(!!entry.editor && (open || page.url.searchParams.get('field') === 'team-website' || !!result));
	const publicUrl = $derived(entry.display?.k ? `${SITE}/teams/${entry.display.k}/` : `${SITE}/teams/`);
	const editUrl = $derived(`${here}?field=team-website#team-website`);
	const codeHref = (folder: string) => (entry.repoHref ? `${entry.repoHref}/tree/main/${folder.replace(/^\/+/, '')}` : '');
	const formData = $derived(result?.data ?? entry.editor?.data);
	const sharedHasErrors = $derived(!!result?.errors.some((e) => e.startsWith('Shared Teams page')));
	const peopleLine = $derived.by(() => {
		const heads = entry.hub?.heads ?? entry.display?.heads ?? [];
		const leads = entry.hub?.leads ?? entry.display?.leads ?? [];
		const parts: string[] = [];
		if (heads.length) parts.push(`${heads.length === 1 ? 'Head' : 'Heads'}: ${heads.join(', ')}`);
		if (leads.length) parts.push(`${leads.length === 1 ? 'Lead' : 'Leads'}: ${leads.map((l) => (l.title ? `${l.name} (${l.title})` : l.name)).join(', ')}`);
		return parts.join(' · ');
	});
</script>

{#if entry.exists || entry.editor}
	<section class="card topic-field" id="team-website">
		<header>
			<h2>On the website</h2>
			{#if entry.editor && !editing}
				<div class="controls">
					{#if !entry.exists}<a class="btn small" href={editUrl}>Add to website</a>{/if}
					{#if canSeeHistory}<a class="hint" href="/site/teams/history">History</a>{/if}
				</div>
			{/if}
		</header>

		{#if entry.exists && entry.display}
			<p class="hint">
				Published on <a href={publicUrl} target="_blank" rel="noopener noreferrer">agenticaiuw.com/teams/{entry.display.k}/ ↗</a>
			</p>
		{:else}
			<p class="hint">Not listed on the public website yet.</p>
		{/if}

		{#if editing && entry.editor && formData}
			<form method="post" action="{here}?/teamWebsite" class="stack" use:siteForm onsubmit={guard}>
				<input type="hidden" name="data" />
				<input type="hidden" name="base" value={entry.editor.base} />
				{#if result?.errors.length}
					<ul class="form-errors" role="alert">
						{#each result.errors as reason}<li>{reason}</li>{/each}
					</ul>
				{/if}
				{#if result?.staleShown}
					<p role="alert">
						The website teams list changed while you were editing. Review the <a href="{here}#team-website">current version</a> before saving, or save again to keep your changes.
					</p>
					<input type="hidden" name="force" value="1" />
				{/if}
				<div data-site-root class="stack">
					<SiteFields {sources} fields={entry.fields} data={formData} teams={[]} board={[]} />
					{#if entry.editor.canEditShared && entry.sharedFields.length && formData.shared}
						<details class="disclose shared-teams-settings" open={sharedHasErrors}>
							<summary>Shared Teams page copy (applies to all teams)</summary>
							<p class="hint">
								Heading, intro, and section labels shown at the top of <a href="{SITE}/teams/" target="_blank" rel="noopener noreferrer">agenticaiuw.com/teams/ ↗</a>.
							</p>
							<div class="stack" data-obj data-k="shared">
								<SiteFields {sources} fields={entry.sharedFields} data={formData.shared} teams={[]} board={[]} />
							</div>
						</details>
					{/if}
				</div>
				<p class="hint">
					Name, head, and leads come from the <a href="/teams/{entry.teamId}?tab=members">{entry.teamName} roster</a>{#if peopleLine}{' '}({peopleLine}){/if}.
				</p>
				<label class="field">
					<span class="label">Change note (optional)</span>
					<input name="note" data-note maxlength="200" value={result?.note ?? ''} />
				</label>
				<div class="row">
					<button class="btn primary">{entry.exists ? 'Save to website' : 'Add to website'}</button>
					{#if !open}<a class="btn" href="{here}#team-website">Cancel</a>{/if}
				</div>
			</form>
			{#if entry.editor.canRemove}
				<form
					method="post"
					action="{here}?/teamWebsite"
					class="remove-form"
					onsubmit={(e) => {
						if (!confirm(`Remove ${entry.teamName} from the public website? The Hub team and its Markdown document stay intact.`)) e.preventDefault();
					}}
				>
					<input type="hidden" name="base" value={entry.editor.base} />
					<input type="hidden" name="remove" value="1" />
					<button class="btn small danger">Remove from website</button>
				</form>
			{/if}
		{:else if entry.exists && entry.display}
			<dl>
				{#if entry.display.line}
					<dt>Description</dt>
					<dd>{entry.display.line}</dd>
				{/if}
				{#if entry.display.goals.length}
					<dt>{entry.goalsLabel}</dt>
					<dd>
						<ul>
							{#each entry.display.goals as goal}<li>{goal}</li>{/each}
						</ul>
					</dd>
				{/if}
				{#if entry.display.code.length}
					<dt>{entry.codeLabel}</dt>
					<dd class="code-links">
						{#each entry.display.code as folder, i}{#if i > 0}{', '}{/if}{#if codeHref(folder)}<a href={codeHref(folder)} target="_blank" rel="noopener noreferrer">{folder} ↗</a>{:else}<code>{folder}</code>{/if}{/each}
					</dd>
				{/if}
				{#if peopleLine}
					<dt>People</dt>
					<dd>{peopleLine} · <a href="/teams/{entry.teamId}?tab=members">Manage roster</a></dd>
				{/if}
			</dl>
		{/if}
	</section>
{/if}

<style>
	.topic-field { max-width: 46rem; margin-top: 1rem; overflow-wrap: anywhere; }
	header, .controls { display: flex; align-items: baseline; gap: .65rem; }
	header { justify-content: space-between; flex-wrap: wrap; }
	h2 { margin: 0; }
	dl { margin: 0.8rem 0 0; }
	dt { font-weight: 650; margin-top: 0.65rem; }
	dd { margin: 0.15rem 0 0; white-space: pre-line; }
	ul { padding-left: 1.25rem; margin: 0.25rem 0 0; }
	.row { display: flex; gap: 8px; flex-wrap: wrap; }
	.shared-teams-settings { margin-top: 0.5rem; padding-top: 0.75rem; border-top: 1px solid var(--line); }
	.shared-teams-settings .hint { margin: 0.35rem 0 0.75rem; }
	.remove-form { margin-top: 1rem; padding-top: 0.75rem; border-top: 1px solid var(--line); }
	.form-errors { color: var(--danger, #e05252); margin: 0; padding-left: 1.25rem; }
</style>
