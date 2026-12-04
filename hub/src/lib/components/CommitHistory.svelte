<script lang="ts">
	import { formatTimestamp } from '$lib/dates';
	import type { CommitEntry } from '$lib/server/kb-commits';

	let {
		commits,
		zone,
		here,
		currentId = null,
		latestId = null,
		startOpen = false
	}: {
		commits: CommitEntry[];
		zone: string;
		here: string;
		currentId?: number | null;
		latestId?: number | null;
		startOpen?: boolean;
	} = $props();
</script>

{#if commits.length}
	<details class="card disclose commit-history" open={startOpen}>
		<summary>Commit history <span class="count">{commits.length}</span></summary>
		<ol class="commit-list">
			{#each commits as c (c.id)}
				<li class="commit-row" class:current={currentId === c.id}>
					<div class="commit-head">
						<div class="commit-main">
							<span class="commit-msg">{c.note || 'Updated document'}</span>
							<span class="commit-meta">
								{#if c.edited_by && c.name}<strong><a href="/people/{c.edited_by}">{c.name}</a></strong>{:else}<strong>{c.name ?? 'Someone'}</strong>{/if} · {formatTimestamp(c.edited_at, zone)}
							</span>
						</div>
						<div class="commit-badges">
							{#if c.status === 'signed'}
								<span
									class="sig-badge signed"
									title="Signed on {c.name ?? 'their'}’s own device with their passkey “{c.signer?.label}” (key {c.signer?.fingerprint}). The Hub can check this signature but can’t make one.{c.signer?.revoked ? ' That key has since been retired; its past signatures still count.' : ''}"
									>Signed by {c.name ?? 'author'}</span
								>
							{:else if c.status === 'verified'}
								<span class="sig-badge verified" title="Recorded by the Hub with a chained SHA-256 hash and the Hub’s own signature. The author didn’t sign it with a passkey.">Hub-verified</span>
							{:else if c.status === 'invalid'}
								<span class="sig-badge invalid" title="The text, author, time, or history chain no longer matches its signature: it was changed after it was saved.">Tampered</span>
							{:else}
								<span class="sig-badge legacy" title="Recorded before commit signing was enabled">Legacy</span>
							{/if}
							<a
								class="commit-sha"
								href={c.id === latestId ? here : `${here}?v=${c.id}`}
								title={c.commitHash || `Revision ${c.id}`}
								aria-current={currentId === c.id ? 'page' : undefined}
							>{c.shortHash}</a>
							{#if c.added || c.removed}
								<span class="diff-stat">
									{#if c.added}<span class="diff-plus">+{c.added}</span>{/if}
									{#if c.removed}<span class="diff-minus">-{c.removed}</span>{/if}
								</span>
							{/if}
						</div>
					</div>
					{#if c.hunks.length}
						<details class="commit-diff">
							<summary>View diff</summary>
							<div class="diff-box" role="region" aria-label="Changes in {c.shortHash}">
								{#each c.hunks as hunk}
									<div class="diff-hunk">{hunk.header}</div>
									{#each hunk.lines as line}
										<div class="diff-line {line.kind}">
											<span class="diff-num">{line.oldLine ?? ''}</span>
											<span class="diff-num">{line.newLine ?? ''}</span>
											<span class="diff-sign">{line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}</span>
											<span class="diff-text">{line.text}</span>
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
	.commit-history { margin-top: 16px; max-width: 54rem; }
	.commit-list { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 10px; }
	.commit-row { padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-2, rgba(255,255,255,0.02)); }
	.commit-row.current { border-color: var(--accent); }
	.commit-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 12px; }
	.commit-main { display: grid; gap: 2px; min-width: 0; }
	.commit-msg { font-weight: 600; overflow-wrap: anywhere; }
	.commit-meta { font-size: 13px; color: var(--muted); }
	.commit-badges { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; flex-shrink: 0; }
	.sig-badge { font-size: 11.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--line); }
	.sig-badge.signed { color: #4ade80; border-color: rgba(74, 222, 128, 0.35); background: rgba(74, 222, 128, 0.1); }
	.sig-badge.verified { color: #93c5fd; border-color: rgba(147, 197, 253, 0.35); background: rgba(147, 197, 253, 0.08); }
	.sig-badge.invalid { color: #f87171; border-color: rgba(248, 113, 113, 0.35); background: rgba(248, 113, 113, 0.1); }
	.sig-badge.legacy { color: var(--muted); }
	.commit-sha { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; padding: 2px 7px; border-radius: 6px; border: 1px solid var(--line); text-decoration: none; color: var(--fg); }
	.commit-sha:hover { border-color: var(--accent); }
	.diff-stat { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; display: inline-flex; gap: 4px; }
	.diff-plus { color: #4ade80; }
	.diff-minus { color: #f87171; }
	.commit-diff { margin-top: 8px; }
	.commit-diff > summary { font-size: 13px; color: var(--muted); cursor: pointer; }
	.diff-box { margin-top: 8px; border: 1px solid var(--line); border-radius: 8px; overflow-x: hidden; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; line-height: 1.5; }
	.diff-hunk { padding: 3px 10px; background: rgba(148, 163, 184, 0.1); color: var(--muted); border-bottom: 1px solid var(--line); }
	.diff-line { display: grid; grid-template-columns: 36px 36px 16px minmax(0, 1fr); padding: 1px 8px; white-space: pre-wrap; word-break: break-word; }
	.diff-line.add { background: rgba(74, 222, 128, 0.12); color: #bbf7d0; }
	.diff-line.del { background: rgba(248, 113, 113, 0.12); color: #fecaca; }
	.diff-num { color: var(--muted); opacity: 0.7; text-align: right; padding-right: 6px; user-select: none; }
	.diff-sign { user-select: none; font-weight: 700; }
</style>
