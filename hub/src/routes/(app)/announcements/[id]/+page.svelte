<script lang="ts">
	import Backlinks from '$lib/components/Backlinks.svelte';
	import CommentThread from '$lib/components/CommentThread.svelte';
	import Field from '$lib/components/Field.svelte';
	import Markdown from '$lib/components/Markdown.svelte';
	import { formatTimestamp } from '$lib/dates';
	import { isExec } from '$lib/perm';
	import { teamTone } from '$lib/ui';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const a = $derived(data.announcement);
	let editing = $state(false);
</script>

<div class="ann-crumb"><a class="hint" href="/announcements">← Announcements</a></div>

<header class="detail-head" style="max-width: 52rem;">
	<div class="detail-head-main">
		<div class="stack" style="gap: 6px; min-width: 0;">
			<div class="ann-badges">
				{#if a.pinned}<span class="pill">Pinned</span>{/if}
				{#if a.team_name}<a class="pill {teamTone(a.team_name, a.team_kind ?? undefined)}" href="/teams/{a.team_id}">{a.team_name}</a>{:else}<span class="pill">Club</span>{/if}
				{#if a.discord_posted_at}<span class="pill done">Posted to {a.discord_target || 'Discord'}</span>{/if}
			</div>
			<h1 style="margin: 0;">{a.title}</h1>
			<p class="hint" style="margin: 0;">{a.author_name ?? 'Club'} · {formatTimestamp(a.created_at, data.zone)}</p>
		</div>
		{#if data.canEdit || data.canMirror}
			<div class="actions">
				{#if data.canMirror && !a.discord_posted_at}
					<form method="post" action="?/discord">
						<button class="btn small" disabled={!data.hasWebhook} title={data.hasWebhook ? 'Mirror this announcement to Discord' : 'Configure a Discord webhook in Settings first'}>Post to Discord</button>
					</form>
				{/if}
				{#if data.canEdit}
					<button type="button" class="btn small" onclick={() => (editing = !editing)}>{editing ? 'Done' : 'Edit'}</button>
				{/if}
			</div>
		{/if}
	</div>
</header>

{#if form?.error}
	<p class="callout bad" style="max-width: 52rem;" role="alert">{form.error}</p>
{/if}

{#if editing && data.canEdit}
	<form method="post" action="?/edit" class="card stack" style="max-width: 52rem; margin-bottom: 18px;" onhubsubmitted={() => (editing = false)}>
		<Field label="Title"><input name="title" required maxlength={200} value={a.title} /></Field>
		<Field label="Message"><textarea name="body" rows={8} required maxlength={15000} value={a.body}></textarea></Field>
		{#if isExec(data.viewer)}
			<label class="check"><input type="checkbox" name="pinned" value="1" checked={!!a.pinned} /> Pin to top</label>
		{/if}
		<div class="ann-edit-foot">
			<button class="btn primary small">Save</button>
			<button
				class="btn danger small"
				formaction="?/remove"
				formnovalidate
				onclick={(e) => { if (!confirm(`Delete “${a.title}”?`)) e.preventDefault(); }}
			>Delete</button>
		</div>
	</form>
{/if}

<article class="card handbook" style="max-width: 52rem;">
	<Markdown text={a.body} />
</article>

<CommentThread comments={data.comments} viewer={data.viewer} timeZone={data.zone} />
<Backlinks items={data.backlinks} />

<style>
	.ann-crumb { margin-bottom: 10px; }
	.ann-badges { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
	.ann-badges a { text-decoration: none; }
	.ann-edit-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
</style>
