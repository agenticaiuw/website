<script lang="ts">
	import { backdropClose, opensDialog } from '$lib/actions.js';
	import Field from '$lib/components/Field.svelte';
	import MemberSelect from '$lib/components/MemberSelect.svelte';
	import WhenInput from '$lib/components/WhenInput.svelte';
	import { formatDate, formatTime } from '$lib/dates';
	import type { socialCalendar } from '$lib/server/knowledge-public';

	type PageData = Awaited<ReturnType<typeof socialCalendar>>;
	type Post = PageData['posts'][number];
	let { data }: { data: PageData } = $props();
	const planned = $derived(data.posts.filter((p) => p.status === 'planned'));
	const posted = $derived(data.posts.filter((p) => p.status === 'posted').reverse());
	const byDay = (posts: Post[]) => {
		const days: [string, Post[]][] = [];
		for (const p of posts) {
			const last = days.at(-1);
			if (last?.[0] === p.post_date) last[1].push(p);
			else days.push([p.post_date, [p]]);
		}
		return days;
	};
</script>

{#snippet postFields(post?: Post)}
	<div class="form-grid">
		<Field label="Platform"><input name="platform" required maxlength={60} list="social-platforms" value={post?.platform ?? ''} /></Field>
		<Field label="Owner"><MemberSelect name="owner_id" members={data.members} selected={post?.owner_id ?? null} blank="" /></Field>
		<Field label="Date"><WhenInput kind="date" name="post_date" required value={post?.post_date ?? data.today} label="Date" /></Field>
		<Field label="Time"><WhenInput kind="time" name="post_time" value={post?.post_time ?? ''} label="Time" /></Field>
		<Field label="Post" wide><textarea name="body" required maxlength={4000} rows={4} value={post?.body ?? ''}></textarea></Field>
		{#if post}<Field label="Link" wide><input type="url" name="link" maxlength={2048} value={post.link} placeholder="https://…" /></Field>{/if}
	</div>
{/snippet}

<datalist id="social-platforms">{#each data.platforms as p (p)}<option value={p}></option>{/each}</datalist>

<h2 class="section-title" id="social-posts">Social posts</h2>
<button type="button" class="btn" aria-haspopup="dialog" aria-controls="new-post" use:opensDialog={'new-post'}>New post</button>
<dialog id="new-post" class="members-dialog" aria-labelledby="new-post-title" use:backdropClose>
	<div class="members-dialog-content stack">
		<header><h2 id="new-post-title">New post</h2><form method="dialog"><button class="btn small">Close</button></form></header>
		<form method="post" action="/site/posts?/add" class="stack">{@render postFields()}<div><button class="btn primary">Add</button></div></form>
	</div>
</dialog>

{#snippet timeline(posts: Post[])}
	<ol class="post-days">
		{#each byDay(posts) as [day, list] (day)}
			<li>
				<h3 class="post-day" class:bad={list[0].status === 'planned' && day < data.today}>{formatDate(day, data.today)}</h3>
				<ul class="post-list">
					{#each list as p (p.id)}
						<li class="card post">
							<div class="post-meta">
								<b>{p.platform}</b>{p.post_time ? ` · ${formatTime(p.post_time)}` : ''}{p.owner ? ` · ${p.owner}` : ''}{#if p.link}{' · '}<a href={p.link} target="_blank" rel="noopener noreferrer">View ↗</a>{/if}
							</div>
							<p class="post-body">{p.body}</p>
							<div class="post-actions">
								<form method="post" action="/site/posts?/status" class="inline"><input type="hidden" name="id" value={p.id} /><button class="btn small{p.status === 'planned' ? ' primary' : ''}">{p.status === 'planned' ? 'Mark posted' : 'Mark planned'}</button></form>
								<button type="button" class="btn small" aria-haspopup="dialog" aria-controls="post-{p.id}" use:opensDialog={`post-${p.id}`}>Edit</button>
								<form method="post" action="/site/posts?/delete" class="inline" data-confirm="Delete this post?"><input type="hidden" name="id" value={p.id} /><button class="btn small danger">Delete</button></form>
							</div>
							<dialog id="post-{p.id}" class="members-dialog" aria-labelledby="post-{p.id}-title" use:backdropClose>
								<div class="members-dialog-content stack">
									<header><h2 id="post-{p.id}-title">Edit post</h2><form method="dialog"><button class="btn small">Close</button></form></header>
									<form method="post" action="/site/posts?/save" class="stack"><input type="hidden" name="id" value={p.id} />{@render postFields(p)}<div><button class="btn primary">Save</button></div></form>
								</div>
							</dialog>
						</li>
					{/each}
				</ul>
			</li>
		{/each}
	</ol>
{/snippet}

<div class="stack">
	{#if planned.length}{@render timeline(planned)}{:else}<p class="muted">Nothing yet.</p>{/if}
	{#if posted.length}<details class="card disclose"><summary>Posted ({posted.length})</summary>{@render timeline(posted)}</details>{/if}
</div>
