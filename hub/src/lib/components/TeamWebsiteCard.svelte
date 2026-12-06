<script lang="ts">
	import { page } from '$app/state';
	import { siteForm } from '$lib/actions.js';
	import type { Sources } from '$lib/knowledge-sources';
	import type { Live } from '$lib/live';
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
		live = {},
		canSeeHistory = false,
		result = null,
		open = false,
		embedded = false,
		guard
	}: {
		entry: TeamWebsiteEntry;
		here: string;
		sources: Sources;
		live?: Live;
		canSeeHistory?: boolean;
		result?: TeamWebsiteResult | null;
		/** The page is being edited, so this card's fields are open too. */
		open?: boolean;
		/** Sits inside the unified KB page card instead of its own floating box. */
		embedded?: boolean;
		/** Can stop a save (unsaved text elsewhere on the page). */
		guard?: (e: Event) => void;
	} = $props();

	const editing = $derived(!!entry.editor && (open || page.url.searchParams.get('field') === 'team-website' || !!result));
	const publicUrl = $derived(entry.display?.k ? `${SITE}/teams/#${entry.display.k}` : `${SITE}/teams/`);
	const editUrl = $derived(`${here}?field=team-website#team-website`);
	const codeHref = (folder: string) => (/^https?:\/\//i.test(folder) ? folder : entry.repoHref ? `${entry.repoHref}/tree/main/${folder.replace(/^\/+/, '')}` : '');
	const codeLabel = (folder: string) => (/^https?:\/\//i.test(folder) ? folder.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') : folder);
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
	<section class={embedded ? 'topic-field topic-embedded' : 'card topic-field'} id="team-website">
		<header>
			<div class="field-title-row">
				<h2>Team summary</h2>
				{#if entry.exists && entry.display}
					<a class="web-badge" href={publicUrl} target="_blank" rel="noopener noreferrer">On website ↗</a>
				{/if}
			</div>
			{#if entry.editor && !editing}
				<div class="controls">
					{#if canSeeHistory}<a class="hint" href="/site/teams/history">History</a>{/if}
					<a class="btn small" href={editUrl}>{entry.exists ? 'Edit' : 'Publish to website'}</a>
				</div>
			{/if}
		</header>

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
					<SiteFields {sources} {live} fields={entry.fields} data={formData} teams={[]} board={[]} />
					{#if entry.editor.canEditShared && entry.sharedFields.length && formData.shared}
						<details class="disclose shared-teams-settings" open={sharedHasErrors}>
							<summary>Shared Teams page copy (applies to all teams)</summary>
							<p class="hint">
								Heading, intro, and section labels shown at the top of <a href="{SITE}/teams/" target="_blank" rel="noopener noreferrer">agenticaiuw.com/teams/ ↗</a>.
							</p>
							<div class="stack" data-obj data-k="shared">
								<SiteFields {sources} {live} fields={entry.sharedFields} data={formData.shared} teams={[]} board={[]} />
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
			<dl class="kv">
				{#if entry.display.line}
					<dt>Description</dt>
					<dd>{entry.display.line}</dd>
				{/if}
				{#if entry.display.goals.length}
					<dt>{entry.goalsLabel}</dt>
					<dd>
						<ul class="rows">
							{#each entry.display.goals as goal}<li>{goal}</li>{/each}
						</ul>
					</dd>
				{/if}
				{#if entry.display.code.length}
					<dt>{entry.codeLabel}</dt>
					<dd class="code-links">
						{#each entry.display.code as folder, i}{#if i > 0}{', '}{/if}{#if codeHref(folder)}<a href={codeHref(folder)} target="_blank" rel="noopener noreferrer">{codeLabel(folder)} ↗</a>{:else}<code>{folder}</code>{/if}{/each}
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
	.topic-embedded { max-width: none; margin-top: 1.5rem; padding-top: 1.35rem; border-top: 1px solid var(--line); }
	.topic-embedded:first-child { margin-top: 0; padding-top: 0; border-top: 0; }
	header, .controls, .field-title-row { display: flex; align-items: center; gap: .6rem; }
	header { justify-content: space-between; flex-wrap: wrap; }
	.field-title-row { flex-wrap: wrap; }
	h2 { margin: 0; }
	.topic-embedded h2 { font-size: 1.12rem; }
	.web-badge { display: inline-flex; align-items: center; height: 22px; padding: 0 9px; border-radius: 999px; background: color-mix(in srgb, var(--good) 14%, var(--surface-2)); border: 1px solid color-mix(in srgb, var(--good) 32%, var(--line)); color: var(--good); font-size: 11.5px; font-weight: 600; text-decoration: none; white-space: nowrap; }
	.web-badge:hover { background: color-mix(in srgb, var(--good) 22%, var(--surface-2)); text-decoration: none; }
	dl.kv { display: grid; grid-template-columns: minmax(8rem, 12rem) minmax(0, 1fr); gap: 0; margin: 0.8rem 0 0; }
	dl.kv > dt, dl.kv > dd { padding: 0.55rem 0; border-top: 1px solid var(--line); }
	dl.kv > dt:first-of-type, dl.kv > dt:first-of-type + dd { border-top: 0; }
	dl.kv > dt { font-weight: 600; color: var(--muted); font-size: 0.92rem; padding-right: 1rem; }
	dl.kv > dd { margin: 0; white-space: pre-line; min-width: 0; }
	.rows { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.35rem; }
	@media (max-width: 640px) {
		dl.kv { grid-template-columns: minmax(0, 1fr); }
		dl.kv > dd { border-top: 0; padding-top: 0; }
	}
	.row { display: flex; gap: 8px; flex-wrap: wrap; }
	.shared-teams-settings { margin-top: 0.5rem; padding-top: 0.75rem; border-top: 1px solid var(--line); }
	.shared-teams-settings .hint { margin: 0.35rem 0 0.75rem; }
	.remove-form { margin-top: 1rem; padding-top: 0.75rem; border-top: 1px solid var(--line); }
	.form-errors { color: var(--danger, #e05252); margin: 0; padding-left: 1.25rem; }
</style>
