<script lang="ts">
	import { formatTimestamp } from '$lib/dates';
	import type { CommitEntry } from '$lib/server/knowledge';

	let { commits, zone, here, currentId = null, latestId = null, startOpen = false }: {
		commits: CommitEntry[]; zone: string; here: string; currentId?: number | null; latestId?: number | null; startOpen?: boolean;
	} = $props();
</script>

{#if commits.length}
	<details class="card disclose ch" open={startOpen}>
		<summary>History <span class="count">{commits.length}</span></summary>
		<ol class="ch-list">
			{#each commits as c (c.id)}
				<li class="ch-row" class:current={currentId === c.id}>
					<div class="ch-head">
						<div class="ch-main">
							<span class="ch-msg">{c.note || 'Updated document'}</span>
							<span class="hint">{#if c.edited_by && c.name}<a href="/people/{c.edited_by}">{c.name}</a>{:else}{c.name ?? 'Someone'}{/if} · {formatTimestamp(c.edited_at, zone)}</span>
						</div>
						<div class="ch-badges">
							{#if c.status === 'invalid'}<span class="pill">Tampered</span>{/if}
							<a class="ch-sha" href={c.id === latestId ? here : `${here}?v=${c.id}`} aria-current={currentId === c.id ? 'page' : undefined}>{c.shortHash}</a>
							{#if c.added || c.removed}<span class="ch-stat">{#if c.added}<span class="plus">+{c.added}</span>{/if}{#if c.removed}<span class="minus">-{c.removed}</span>{/if}</span>{/if}
						</div>
					</div>
					{#if c.hunks.length}
						<details class="ch-diff">
							<summary class="hint">Diff</summary>
							<div class="diff-box">
								{#each c.hunks as hunk}
									<div class="diff-hunk">{hunk.header}</div>
									{#each hunk.lines as l}
										<div class="diff-line {l.kind}">
											<span class="dn">{l.oldLine ?? ''}</span><span class="dn">{l.newLine ?? ''}</span>
											<span>{l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}</span><span>{l.text}</span>
										</div>
									{/each}
								{/each}
							</div>
						</details>
					{/if}
				</li>
			{/each}
		</ol>
	</details>
{/if}

<style>
	.ch { margin-top: 16px; max-width: 54rem; }
	.ch-list { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 8px; }
	.ch-row { padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-2); }
	.ch-row.current { border-color: var(--accent); }
	.ch-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px; }
	.ch-main { display: grid; gap: 2px; min-width: 0; }
	.ch-msg { font-weight: 600; overflow-wrap: anywhere; }
	.ch-badges { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; flex-shrink: 0; }
	.ch-sha, .ch-stat, .diff-box { font-family: var(--mono); font-size: 12px; }
	.ch-sha { padding: 2px 7px; border-radius: 6px; border: 1px solid var(--line); text-decoration: none; color: var(--fg); }
	.ch-stat { display: inline-flex; gap: 4px; }
	.plus { color: #4ade80; }
	.minus { color: #f87171; }
	.ch-diff { margin-top: 8px; }
	.diff-box { margin-top: 6px; border: 1px solid var(--line); border-radius: 8px; line-height: 1.5; }
	.diff-hunk { padding: 3px 10px; background: rgba(148,163,184,.1); color: var(--muted); border-bottom: 1px solid var(--line); }
	.diff-line { display: grid; grid-template-columns: 36px 36px 14px minmax(0,1fr); padding: 1px 8px; white-space: pre-wrap; word-break: break-word; }
	.diff-line.add { background: rgba(74,222,128,.12); color: #bbf7d0; }
	.diff-line.del { background: rgba(248,113,113,.12); color: #fecaca; }
	.dn { color: var(--muted); opacity: .7; text-align: right; padding-right: 6px; user-select: none; }
</style>
