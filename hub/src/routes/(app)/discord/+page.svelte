<script lang="ts">
	import PageHead from '$lib/components/PageHead.svelte';
	import { formatTimestamp } from '$lib/dates';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Attachment = { filename?: string; url?: string };
	type Embed = { title?: string; description?: string; url?: string };

	function parseJson<T>(raw: string): T[] {
		try {
			const parsed = JSON.parse(raw);
			return Array.isArray(parsed) ? (parsed as T[]) : [];
		} catch {
			return [];
		}
	}

	const groupedChannels = $derived.by(() => {
		const map = new Map<string, typeof data.channels>();
		for (const c of data.channels) {
			const key = c.category_name || 'Channels';
			(map.get(key) ?? map.set(key, []).get(key)!).push(c);
		}
		return [...map.entries()];
	});
</script>

<PageHead title="Discord archive" sub={data.status.summary || undefined}>
	{#snippet actions()}
		{#if data.canSync}
			<form method="post" action="?/backfill">
				<button class="btn small">Sync history</button>
			</form>
		{/if}
	{/snippet}
</PageHead>

{#if data.channels.length === 0 && data.messages.length === 0}
	<div class="card stack" style="max-width: 42rem;">
		<p style="margin: 0;">No Discord messages synced yet. Badger Bot automatically backfills every readable channel and streams new messages here.</p>
		{#if data.canSync}
			<form method="post" action="?/backfill">
				<input type="hidden" name="force" value="1" />
				<button class="btn primary small">Start full server backfill</button>
			</form>
		{/if}
	</div>
{:else}
	<div class="dc-shell">
		<aside class="dc-channels" aria-label="Discord channels">
			<form method="get" action="/discord" class="dc-search">
				<input type="search" name="q" value={data.q} placeholder="Search all channels…" aria-label="Search Discord archive" />
				{#if data.q}<a class="link-btn small" href="/discord">Clear</a>{/if}
			</form>
			<div class="dc-groups">
				{#each groupedChannels as [cat, list] (cat)}
					<div class="dc-group">
						<div class="dc-cat">{cat}</div>
						<ul>
							{#each list as ch (ch.id)}
								<li>
									<a href="/discord?channel={encodeURIComponent(ch.id)}" class:active={data.activeChannel?.id === ch.id && !data.q}>
										<span class="dc-ch-name">{ch.type === 10 || ch.type === 11 || ch.type === 12 ? '↳ ' : '#'}{ch.name}{#if ch.is_private}<svg class="dc-lock" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="Private channel"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>{/if}</span>
										{#if ch.message_count}<span class="count">{ch.message_count}</span>{/if}
									</a>
								</li>
							{/each}
						</ul>
					</div>
				{/each}
			</div>
		</aside>

		<section class="card dc-feed" aria-label="Messages">
			<header class="dc-feed-head">
				<div>
					<h2 class="section-title" style="margin: 0;">
						{#if data.q}Search: “{data.q}”{:else if data.activeChannel}#{data.activeChannel.name}{:else}Recent messages{/if}
					</h2>
					{#if !data.q && data.activeChannel?.topic}
						<p class="hint" style="margin: 4px 0 0;">{data.activeChannel.topic}</p>
					{/if}
				</div>
				{#if data.oldestId}
					<a class="btn small" href="/discord?{data.activeChannel ? `channel=${encodeURIComponent(data.activeChannel.id)}&` : ''}{data.q ? `q=${encodeURIComponent(data.q)}&` : ''}before={encodeURIComponent(data.oldestId)}">Older messages</a>
				{/if}
			</header>

			{#if data.messages.length === 0}
				<p class="empty" style="margin: 12px 0 0;">No messages here yet.</p>
			{:else}
				<ol class="dc-msg-list">
					{#each data.messages as m (m.id)}
						{@const atts = parseJson<Attachment>(m.attachments_json)}
						{@const embeds = parseJson<Embed>(m.embeds_json)}
						<li id="msg-{m.id}" class="dc-msg">
							<div class="dc-msg-head">
								{#if m.member_id && m.member_name}
									<a href="/people/{m.member_id}" class="dc-author">{m.member_name}</a>
								{:else}
									<span class="dc-author">{m.author_name}</span>
								{/if}
								{#if m.author_bot}<span class="pill">Bot</span>{/if}
								{#if data.q && m.channel_name}<a class="hint" href="/discord?channel={encodeURIComponent(m.channel_id)}#msg-{m.id}">#{m.channel_name}</a>{/if}
								<time class="hint">{formatTimestamp(m.created_at, data.zone)}{#if m.edited_at}{' · edited'}{/if}</time>
							</div>
							{#if m.content}
								<p class="dc-msg-body">{m.content}</p>
							{/if}
							{#if atts.length > 0}
								<div class="dc-atts">
									{#each atts as a}
										{#if a.url}<a href={a.url} target="_blank" rel="noopener noreferrer" class="pill">{a.filename || 'Attachment'} ↗</a>{/if}
									{/each}
								</div>
							{/if}
							{#if embeds.length > 0}
								<div class="dc-embeds">
									{#each embeds as eb}
										<div class="dc-embed">
											{#if eb.title}
												{#if eb.url}<a href={eb.url} target="_blank" rel="noopener noreferrer"><strong>{eb.title}</strong></a>{:else}<strong>{eb.title}</strong>{/if}
											{/if}
											{#if eb.description}<p class="hint" style="margin: 2px 0 0;">{eb.description}</p>{/if}
										</div>
									{/each}
								</div>
							{/if}
						</li>
					{/each}
				</ol>
			{/if}
		</section>
	</div>
{/if}

<style>
	.dc-shell { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 18px; align-items: start; }
	.dc-channels { display: grid; gap: 12px; position: sticky; top: 18px; max-height: calc(100dvh - 110px); overflow-y: auto; }
	.dc-search { display: flex; align-items: center; gap: 8px; }
	.dc-search input { flex: 1; min-width: 0; min-height: 36px; padding: 6px 10px; font-size: 0.88rem; }
	.dc-search a { flex: none; }
	.dc-groups { display: grid; gap: 12px; }
	.dc-cat { font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); padding: 0 8px 4px; }
	.dc-group ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 2px; }
	.dc-group a { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 9px; border-radius: 8px; text-decoration: none; color: var(--muted); font-size: 0.88rem; }
	.dc-group a:hover { background: var(--surface-2); color: var(--fg); }
	.dc-group a.active { background: var(--raised); color: var(--fg); font-weight: 600; }
	.dc-ch-name { display: inline-flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.dc-lock { flex: none; color: var(--muted); }
	.dc-feed { min-width: 0; display: grid; gap: 14px; }
	.dc-feed-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
	.dc-msg-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 12px; }
	.dc-msg { display: grid; gap: 4px; padding-bottom: 12px; border-bottom: 1px solid var(--line); min-width: 0; }
	.dc-msg:last-child { border-bottom: 0; padding-bottom: 0; }
	.dc-msg-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 8px; font-size: 0.86rem; }
	.dc-author { font-weight: 600; color: var(--fg); text-decoration: none; }
	a.dc-author:hover { text-decoration: underline; }
	.dc-msg-body { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.5; font-size: 0.94rem; }
	.dc-atts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
	.dc-atts a { text-decoration: none; }
	.dc-embeds { display: grid; gap: 6px; margin-top: 4px; }
	.dc-embed { padding: 8px 10px; border-left: 3px solid var(--line-strong); background: var(--bg); border-radius: 6px; font-size: 0.86rem; overflow-wrap: anywhere; }
	@media (max-width: 820px) {
		.dc-shell { grid-template-columns: minmax(0, 1fr); }
		.dc-channels { position: static; max-height: 280px; }
	}
</style>
