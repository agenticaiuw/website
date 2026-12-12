<script lang="ts">
	import Markdown from './Markdown.svelte';
	import { formatTimestamp } from '$lib/dates';
	import { isExec } from '$lib/perm';
	import type { HubCommentRow } from '$lib/server/integrations';
	import type { Viewer } from '$lib/types';

	let {
		comments,
		viewer,
		timeZone,
		commentAction = '?/comment',
		deleteAction = '?/deleteComment',
		title = 'Discussion',
		fullWidth = false
	}: {
		comments: HubCommentRow[];
		viewer: Viewer;
		timeZone: string;
		commentAction?: string;
		deleteAction?: string;
		title?: string;
		fullWidth?: boolean;
	} = $props();

	let body = $state('');
</script>

<section class="card stack ct-wrap" class:ct-full={fullWidth} aria-label={title}>
	<h2 class="section-title" style="margin: 0;">
		{title}
		{#if comments.length > 0}<span class="count">{comments.length}</span>{/if}
	</h2>

	{#if comments.length > 0}
		<ol class="ct-list">
			{#each comments as c (c.id)}
				<li class="ct-item">
					<div class="ct-head">
						<div class="ct-who">
							{#if c.member_id && c.member_name}
								<a href="/people/{c.member_id}"><b>{c.member_name}</b></a>
							{:else}
								<b>{c.member_name ?? 'Member'}</b>
							{/if}
							<time class="hint">{formatTimestamp(c.created_at, timeZone)}</time>
						</div>
						{#if isExec(viewer) || c.member_id === viewer.id}
							<form method="post" action={deleteAction}>
								<input type="hidden" name="comment_id" value={c.id} />
								<button type="submit" class="link-btn small ct-del">Delete</button>
							</form>
						{/if}
					</div>
					<div class="ct-body"><Markdown text={c.body} /></div>
				</li>
			{/each}
		</ol>
	{/if}

	<form method="post" action={commentAction} class="stack ct-form" onhubsubmitted={() => (body = '')}>
		<textarea
			name="body"
			rows={2}
			maxlength={5000}
			required
			bind:value={body}
			placeholder="Add a comment… (type / to link)"
			aria-label="Add a comment"
		></textarea>
		<div><button class="btn small">Comment</button></div>
	</form>
</section>

<style>
	.ct-wrap { max-width: 52rem; margin-top: 18px; }
	.ct-wrap.ct-full { max-width: none; }
	.ct-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; }
	.ct-item { padding: 10px 12px; border-radius: 10px; background: var(--bg); border: 1px solid var(--line); display: grid; gap: 6px; min-width: 0; }
	.ct-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
	.ct-who { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; font-size: 0.88rem; }
	.ct-who a { text-decoration: none; color: var(--fg); }
	.ct-who a:hover { text-decoration: underline; }
	.ct-del { color: var(--muted); }
	.ct-del:hover { color: var(--danger, #f87171); }
	.ct-body { font-size: 0.93rem; min-width: 0; overflow-wrap: anywhere; }
	.ct-body :global(p:first-child) { margin-top: 0; }
	.ct-body :global(p:last-child) { margin-bottom: 0; }
	.ct-form { gap: 8px; }
</style>
