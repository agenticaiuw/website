<script lang="ts">
	import { backdropClose, opensDialog } from '$lib/actions.js';
	import Field from '$lib/components/Field.svelte';
	import Markdown from '$lib/components/Markdown.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { formatTimestamp } from '$lib/dates';
	import { isExec } from '$lib/perm';
	import { teamTone } from '$lib/ui';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form?: ActionData } = $props();
	const v = $derived(data.viewer);
	let selectedTeamId = $state('');

	$effect(() => {
		selectedTeamId = data.canPostClub ? '' : String(data.postableTeams[0]?.id ?? '');
	});

	const webhookReady = $derived(
		selectedTeamId ? data.configuredTeamWebhooks.includes(Number(selectedTeamId)) || data.hasClubWebhook : data.hasClubWebhook
	);
</script>

<PageHead title="Announcements">
	{#snippet actions()}
		{#if data.canCreate}
			<button type="button" class="btn primary" aria-haspopup="dialog" aria-controls="new-announcement" use:opensDialog={'new-announcement'}>New announcement</button>
		{/if}
	{/snippet}
</PageHead>

{#if form?.error}
	<p class="callout bad" role="alert">{form.error}</p>
{/if}

{#if data.canCreate}
	<dialog id="new-announcement" class="members-dialog" aria-labelledby="new-ann-title" use:backdropClose>
		<div class="members-dialog-content stack">
			<header>
				<h2 id="new-ann-title">New announcement</h2>
				<form method="dialog"><button class="btn small">Close</button></form>
			</header>
			<form method="post" action="?/create" class="stack">
				<Field label="Title"><input name="title" required maxlength={200} placeholder="Weekly update…" /></Field>
				<Field label="Audience">
					<select name="team_id" bind:value={selectedTeamId}>
						{#if data.canPostClub}<option value="">Whole club</option>{/if}
						{#each data.postableTeams as t (t.id)}<option value={String(t.id)}>{t.name}</option>{/each}
					</select>
				</Field>
				<Field label="Message"><textarea name="body" rows={7} required maxlength={15000} placeholder="Write the update… (type / to link Hub pages, meetings, or tasks)"></textarea></Field>
				<div class="ann-checks">
					{#if isExec(v)}<label class="check"><input type="checkbox" name="pinned" value="1" /> Pin to top</label>{/if}
					<label class="check">
						<input type="checkbox" name="post_to_discord" value="1" checked={webhookReady} />
						Also post to Discord
						{#if !webhookReady && isExec(v)}
							<span class="hint">(<a href="/settings#integrations">add webhook in Settings</a>)</span>
						{/if}
					</label>
				</div>
				<div><button class="btn primary">Publish</button></div>
			</form>
		</div>
	</dialog>
{/if}

{#if data.announcements.length === 0}
	<p class="empty">No announcements yet.</p>
{:else}
	<div class="ann-list">
		{#each data.announcements as a (a.id)}
			<article class="card ann-card">
				<header class="ann-head">
					<div class="ann-tags">
						{#if a.pinned}<span class="pill">Pinned</span>{/if}
						{#if a.team_name}<span class="pill {teamTone(a.team_name, a.team_kind ?? undefined)}">{a.team_name}</span>{:else}<span class="pill">Club</span>{/if}
						{#if a.discord_posted_at}<span class="pill done">Discord</span>{/if}
					</div>
					<time class="hint">{formatTimestamp(a.created_at, data.zone)}</time>
				</header>
				<h2 class="ann-title"><a href="/announcements/{a.id}">{a.title}</a></h2>
				<div class="ann-preview"><Markdown text={a.body.length > 420 ? `${a.body.slice(0, 420).trimEnd()}…` : a.body} /></div>
				<footer class="ann-foot hint">
					<span>{a.author_name ?? 'Club'}</span>
					<a href="/announcements/{a.id}">{a.comment_count ? `${a.comment_count} comment${a.comment_count === 1 ? '' : 's'}` : 'Read & comment →'}</a>
				</footer>
			</article>
		{/each}
	</div>
{/if}

<style>
	.ann-list { display: grid; gap: 14px; max-width: 52rem; }
	.ann-card { display: grid; gap: 8px; }
	.ann-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
	.ann-tags { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
	.ann-title { margin: 0; font-size: 1.18rem; line-height: 1.3; }
	.ann-title a { color: var(--fg); text-decoration: none; }
	.ann-title a:hover { text-decoration: underline; }
	.ann-preview { font-size: 0.94rem; color: var(--fg); overflow-wrap: anywhere; }
	.ann-preview :global(p:first-child) { margin-top: 0; }
	.ann-preview :global(p:last-child) { margin-bottom: 0; }
	.ann-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-top: 6px; border-top: 1px solid var(--line); font-size: 0.84rem; }
	.ann-checks { display: flex; flex-wrap: wrap; gap: 10px 18px; align-items: center; }
</style>
