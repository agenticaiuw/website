<script lang="ts">
	import Markdown from '$lib/components/Markdown.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import { formatTimestamp } from '$lib/dates';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const repo = $derived(data.activeRepo);
	const baseHref = $derived(repo ? `/github?repo=${encodeURIComponent(repo.full_name)}` : '/github');
</script>

<PageHead title="GitHub · {data.org}" sub={data.status.summary || undefined}>
	{#snippet actions()}
		<a class="btn small" href="https://github.com/{encodeURIComponent(data.org)}" target="_blank" rel="noopener noreferrer">Open GitHub ↗</a>
		{#if data.canSync}
			<form method="post" action="?/sync">
				<button class="btn small primary">Sync org</button>
			</form>
		{/if}
	{/snippet}
</PageHead>

{#if data.repos.length === 0}
	<div class="card stack" style="max-width: 42rem;">
		<p style="margin: 0;">No repositories synced from <b>github.com/{data.org}</b> yet.</p>
		{#if data.canSync}
			<form method="post" action="?/sync"><button class="btn primary small">Sync {data.org} now</button></form>
		{/if}
	</div>
{:else}
	<nav class="gh-repos" aria-label="Repositories">
		{#each data.repos as r (r.full_name)}
			<a href="/github?repo={encodeURIComponent(r.full_name)}" class="gh-repo-pill" class:active={repo?.full_name === r.full_name}>
				<span>{r.name}</span>
				{#if r.language}<span class="hint">{r.language}</span>{/if}
			</a>
		{/each}
	</nav>

	{#if repo}
		<div class="gh-repo-bar">
			<div class="gh-repo-info">
				<a href={repo.html_url} target="_blank" rel="noopener noreferrer" class="gh-repo-link">{repo.full_name} ↗</a>
				{#if repo.description}<span class="hint">{repo.description}</span>{/if}
			</div>
			<nav class="seg" aria-label="Repository view">
				<a href="{baseHref}&tab=code" class:on={data.tab === 'code'}>Code ({repo.file_count ?? data.files.length})</a>
				<a href="{baseHref}&tab=commits" class:on={data.tab === 'commits'}>Commits ({data.commits.length})</a>
				<a href="{baseHref}&tab=prs" class:on={data.tab === 'prs'}>PRs &amp; Issues ({data.items.length})</a>
			</nav>
		</div>

		{#if data.tab === 'code'}
			<div class="gh-code-shell">
				<aside class="card gh-tree">
					<form method="get" action="/github" class="gh-file-search">
						<input type="hidden" name="repo" value={repo.full_name} />
						<input type="hidden" name="tab" value="code" />
						<input type="search" name="q" value={data.q} placeholder="Filter files or code…" aria-label="Filter files" />
					</form>
					<ul class="gh-file-list">
						<li><a href="{baseHref}&tab=code" class:active={!data.openFile}>README</a></li>
						{#each data.files as f (f.path)}
							<li>
								<a href="{baseHref}&tab=code&path={encodeURIComponent(f.path)}" class:active={data.openFile?.file.path === f.path} title={f.path}>
									<span>{f.path}</span>
								</a>
							</li>
						{/each}
					</ul>
				</aside>

				<article class="card gh-viewer">
					{#if data.openFile}
						<header class="gh-viewer-head">
							<code class="gh-viewer-path">{data.openFile.file.path}</code>
							<a class="link-btn small" href="{repo.html_url}/blob/{encodeURIComponent(repo.default_branch)}/{data.openFile.file.path}" target="_blank" rel="noopener noreferrer">View on GitHub ↗</a>
						</header>
						{#if data.openFile.file.path.toLowerCase().endsWith('.md')}
							<div class="handbook" style="padding: 0; max-width: none;"><Markdown text={data.openFile.content} /></div>
						{:else}
							<pre class="gh-pre"><code>{data.openFile.content}</code></pre>
						{/if}
					{:else if repo.readme}
						<div class="handbook" style="padding: 0; max-width: none;"><Markdown text={repo.readme} /></div>
					{:else}
						<p class="empty">Select a file on the left to inspect its source.</p>
					{/if}
				</article>
			</div>
		{:else if data.tab === 'commits'}
			<section class="card stack" style="max-width: 56rem;">
				{#if data.commits.length === 0}
					<p class="empty" style="margin: 0;">No commits synced yet.</p>
				{:else}
					<ul class="gh-list">
						{#each data.commits as c (c.sha)}
							<li class="gh-row-box">
								<div class="gh-row-main">
									<a href={c.html_url} target="_blank" rel="noopener noreferrer" class="gh-title">{c.message.split('\n')[0]}</a>
									<span class="hint">
										{#if c.member_id && c.member_name}<a href="/people/{c.member_id}">{c.member_name}</a>{:else}{c.author_name || c.author_login}{/if}
										{' · '}{formatTimestamp(c.committed_at, data.zone)}
									</span>
								</div>
								<a href={c.html_url} target="_blank" rel="noopener noreferrer" class="pill gh-sha"><code>{c.sha.slice(0, 7)}</code></a>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{:else}
			<section class="card stack" style="max-width: 56rem;">
				{#if data.items.length === 0}
					<p class="empty" style="margin: 0;">No PRs or issues in this repository yet.</p>
				{:else}
					<ul class="gh-list">
						{#each data.items as g (`${g.repo}#${g.number}`)}
							<li class="gh-row-box">
								<div class="gh-row-main">
									<a href={g.html_url} target="_blank" rel="noopener noreferrer" class="gh-title">{g.title}</a>
									<span class="hint">
										#{g.number} · {g.kind === 'pr' ? 'PR' : 'Issue'} ·
										{#if g.member_id && g.member_name}<a href="/people/{g.member_id}">{g.member_name}</a>{:else}@{g.author_login}{/if}
										{' · '}{formatTimestamp(g.updated_at, data.zone)}
									</span>
								</div>
								<span class="pill" class:done={g.state === 'merged'} class:overdue={g.state === 'closed'}>
									{g.draft && g.state === 'open' ? 'Draft' : g.state === 'merged' ? 'Merged' : g.state === 'open' ? 'Open' : 'Closed'}
								</span>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/if}
	{/if}
{/if}

<style>
	.gh-repos { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
	.gh-repo-pill { display: inline-flex; align-items: baseline; gap: 7px; padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line); background: var(--surface); color: var(--fg); text-decoration: none; font-size: 0.88rem; font-weight: 500; }
	.gh-repo-pill:hover { border-color: var(--line-strong); background: var(--raised); }
	.gh-repo-pill.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, var(--surface)); font-weight: 600; }
	.gh-repo-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
	.gh-repo-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	.gh-repo-link { font-weight: 600; color: var(--fg); text-decoration: none; }
	.gh-repo-link:hover { text-decoration: underline; }
	.gh-repo-bar .seg { display: inline-flex; padding: 2px; gap: 2px; }
	.gh-repo-bar .seg a { padding: 5px 11px; border-radius: 7px; text-decoration: none; color: var(--muted); font-size: 0.84rem; font-weight: 600; }
	.gh-repo-bar .seg a.on { background: var(--raised); color: var(--fg); }
	.gh-code-shell { display: grid; grid-template-columns: 270px minmax(0, 1fr); gap: 16px; align-items: start; }
	.gh-tree { padding: 12px; display: grid; gap: 10px; max-height: calc(100dvh - 180px); overflow-y: auto; position: sticky; top: 18px; }
	.gh-file-search input { min-height: 34px; padding: 5px 10px; font-size: 0.85rem; }
	.gh-file-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 2px; }
	.gh-file-list a { display: block; padding: 5px 8px; border-radius: 7px; text-decoration: none; color: var(--muted); font: 500 0.82rem/1.35 var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.gh-file-list a:hover { background: var(--surface-2); color: var(--fg); }
	.gh-file-list a.active { background: var(--raised); color: var(--fg); font-weight: 600; }
	.gh-viewer { min-width: 0; overflow-x: auto; }
	.gh-viewer-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding-bottom: 10px; margin-bottom: 12px; border-bottom: 1px solid var(--line); }
	.gh-viewer-path { font-size: 0.86rem; overflow-wrap: anywhere; }
	.gh-pre { margin: 0; padding: 12px; border-radius: 10px; background: var(--bg); border: 1px solid var(--line); overflow-x: auto; font: 400 0.82rem/1.55 var(--mono); color: var(--fg); }
	.gh-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
	.gh-row-box { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 9px 12px; border-radius: 10px; border: 1px solid var(--line); background: var(--bg); }
	.gh-row-main { display: grid; gap: 2px; min-width: 0; }
	.gh-title { font-weight: 500; font-size: 0.92rem; color: var(--fg); text-decoration: none; overflow-wrap: anywhere; }
	.gh-title:hover { text-decoration: underline; }
	.gh-sha { text-decoration: none; flex: none; }
	@media (max-width: 820px) {
		.gh-code-shell { grid-template-columns: minmax(0, 1fr); }
		.gh-tree { position: static; max-height: 260px; }
	}
</style>
