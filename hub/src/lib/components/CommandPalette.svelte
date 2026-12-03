<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import Markdown from './Markdown.svelte';
	import type { HubLinkItem } from '../../routes/(app)/hub-links/+server';

	let { open = $bindable(false) }: { open: boolean } = $props();

	let mode = $state<'search' | 'ai'>('search');
	let query = $state('');
	let items = $state<HubLinkItem[]>([]);
	let activeIdx = $state(0);
	let loading = $state(false);
	let semanticRanFor = $state('');
	let fetchTimer: ReturnType<typeof setTimeout> | null = null;

	// AI / MCP state
	let aiRunning = $state(false);
	let aiStatus = $state('');
	let aiReply = $state('');
	let aiSteps = $state<{ tool: string; ok: boolean; summary: string }[]>([]);
	let aiError = $state('');

	let inputEl: HTMLInputElement | null = $state(null);

	const KIND_LABELS: Record<HubLinkItem['kind'], string> = {
		person: 'Person',
		team: 'Team',
		subteam: 'Subteam',
		kb: 'Document',
		task: 'Task',
		board: 'Unassigned',
		meeting: 'Meeting',
		update: 'Update',
		email: 'Email',
		contact: 'Contact',
		file: 'File'
	};

	type Row =
		| { type: 'item'; item: HubLinkItem }
		| { type: 'semantic'; q: string }
		| { type: 'ai'; q: string };

	const rows = $derived.by((): Row[] => {
		const out: Row[] = items.map((item) => ({ type: 'item', item }));
		const q = query.trim();
		if (q.length >= 2) {
			if (semanticRanFor !== q) out.push({ type: 'semantic', q });
			out.push({ type: 'ai', q });
		}
		return out;
	});

	async function runSearch(q: string, semantic = false) {
		loading = true;
		try {
			const res = await fetch(
				`/hub-links?q=${encodeURIComponent(q)}&kind=all${semantic ? '&semantic=1' : ''}`,
				{ headers: { accept: 'application/json' } }
			);
			if (res.ok) {
				const data = (await res.json()) as { items: HubLinkItem[] };
				items = data.items ?? [];
				if (semantic) {
					semanticRanFor = q;
					activeIdx = 0;
				}
			}
		} catch {
			// Ignore transient search errors.
		} finally {
			loading = false;
		}
	}

	async function runAi(promptText?: string) {
		const prompt = (promptText ?? query).trim();
		if (!prompt || aiRunning) return;
		mode = 'ai';
		aiRunning = true;
		aiStatus = 'Connecting to Hub AI…';
		aiError = '';
		aiReply = '';
		aiSteps = [];
		try {
			const res = await fetch('/hub-assistant', {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
				body: JSON.stringify({ prompt })
			});
			if (!res.ok || !res.body) {
				aiError = `Could not run Hub AI (${res.status}).`;
				return;
			}
			const reader = res.body.getReader();
			const decoder = new TextDecoder();
			let buf = '';
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				buf += decoder.decode(value, { stream: true });
				const lines = buf.split('\n');
				buf = lines.pop() ?? '';
				for (const line of lines) {
					if (!line.trim()) continue;
					try {
						const ev = JSON.parse(line) as {
							type: string;
							text?: string;
							step?: { tool: string; ok: boolean; summary: string };
							reply?: string;
							message?: string;
						};
						if (ev.type === 'status' && ev.text) aiStatus = ev.text;
						else if (ev.type === 'step' && ev.step) aiSteps = [...aiSteps, ev.step];
						else if (ev.type === 'done') {
							aiReply = ev.reply ?? 'Done.';
							aiStatus = '';
						} else if (ev.type === 'error') {
							aiError = ev.message || 'Hub AI failed.';
							aiStatus = '';
						}
					} catch {
						// Ignore malformed chunk.
					}
				}
			}
		} catch {
			aiError = 'Could not reach Hub AI.';
		} finally {
			aiRunning = false;
			aiStatus = '';
		}
	}

	function close() {
		open = false;
	}

	function activate(row: Row) {
		if (row.type === 'item') {
			close();
			goto(row.item.href);
		} else if (row.type === 'semantic') {
			runSearch(row.q, true);
		} else if (row.type === 'ai') {
			runAi(row.q);
		}
	}

	$effect(() => {
		if (open) {
			activeIdx = 0;
			tick().then(() => inputEl?.focus());
			if (mode === 'search' && !query.trim() && items.length === 0) {
				runSearch('', false);
			}
		}
	});

	$effect(() => {
		if (!open || mode !== 'search') return;
		const q = query.trim();
		activeIdx = 0;
		if (fetchTimer) clearTimeout(fetchTimer);
		fetchTimer = setTimeout(() => runSearch(q, false), 90);
	});

	function handleInputKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			close();
			return;
		}
		if (mode === 'ai') {
			if (e.key === 'Enter' && !e.shiftKey) {
				e.preventDefault();
				runAi();
			}
			return;
		}
		if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && query.trim()) {
			e.preventDefault();
			runAi();
			return;
		}
		if (e.key === 'ArrowDown' && rows.length) {
			e.preventDefault();
			activeIdx = (activeIdx + 1) % rows.length;
		} else if (e.key === 'ArrowUp' && rows.length) {
			e.preventDefault();
			activeIdx = (activeIdx - 1 + rows.length) % rows.length;
		} else if (e.key === 'Enter') {
			e.preventDefault();
			const q = query.trim();
			// If nothing matched keyword search yet, Enter immediately runs EmbeddingGemma semantic search!
			if (items.length === 0 && q.length >= 2 && semanticRanFor !== q) {
				runSearch(q, true);
				return;
			}
			const chosen = rows[activeIdx] ?? rows[0];
			if (chosen) activate(chosen);
		}
	}

	onMount(() => {
		const onGlobalKey = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
				e.preventDefault();
				open = !open;
			}
		};
		window.addEventListener('keydown', onGlobalKey);
		return () => window.removeEventListener('keydown', onGlobalKey);
	});
</script>

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
	<div class="cmdk-backdrop" onclick={(e) => e.target === e.currentTarget && close()}>
		<div class="cmdk-modal" role="dialog" aria-modal="true" aria-label="Search Hub or ask AI">
			<div class="cmdk-top">
				<div class="seg cmdk-tabs" role="tablist">
					<button type="button" class:active={mode === 'search'} onclick={() => { mode = 'search'; tick().then(() => inputEl?.focus()); }}>
						Search
					</button>
					<button type="button" class:active={mode === 'ai'} onclick={() => { mode = 'ai'; tick().then(() => inputEl?.focus()); }}>
						Ask AI · MCP
					</button>
				</div>
				<button type="button" class="link-btn small" onclick={close}>Esc</button>
			</div>

			<div class="cmdk-input-row">
				<input
					bind:this={inputEl}
					bind:value={query}
					placeholder={mode === 'ai'
						? 'Ask anything about the club or tell the Hub to do something (e.g. create subteams, tasks)…'
						: 'Search everything in the Hub… (Enter for semantic search · ⌘↵ for AI)'}
					onkeydown={handleInputKeydown}
				/>
				{#if mode === 'ai'}
					<button type="button" class="btn small primary" disabled={aiRunning || !query.trim()} onclick={() => runAi()}>
						{aiRunning ? 'Running…' : 'Run'}
					</button>
				{/if}
			</div>

			{#if mode === 'search'}
				<div class="cmdk-list" role="listbox">
					{#if rows.length === 0}
						<p class="cmdk-empty">{loading ? 'Searching…' : 'Type to search people, teams, docs, meetings, tasks, emails, contacts, and files.'}</p>
					{:else}
						{#each rows as row, i}
							<button
								type="button"
								class="cmdk-item"
								class:active={i === activeIdx}
								role="option"
								aria-selected={i === activeIdx}
								onmouseenter={() => (activeIdx = i)}
								onclick={() => activate(row)}
							>
								<div class="cmdk-item-main">
									<span class="cmdk-item-title">
										{row.type === 'item'
											? row.item.title
											: row.type === 'semantic'
												? `Semantic search for “${row.q}”`
												: `Ask Hub AI / MCP: “${row.q}”`}
									</span>
									<span class="cmdk-item-sub">
										{row.type === 'item'
											? row.item.subtitle
											: row.type === 'semantic'
												? 'Search by meaning across the whole Hub using Google EmbeddingGemma'
												: 'Answer questions or execute Hub MCP tools directly'}
									</span>
								</div>
								<span class="cmdk-badge">
									{row.type === 'item'
										? row.item.semantic
											? `${KIND_LABELS[row.item.kind]} · AI`
											: KIND_LABELS[row.item.kind]
										: row.type === 'semantic'
											? 'Enter ↵'
											: '⌘↵'}
								</span>
							</button>
						{/each}
					{/if}
				</div>
			{:else}
				<div class="cmdk-ai-body">
					{#if aiError}
						<p class="bad" style="margin: 0;">{aiError}</p>
					{/if}
					{#if aiStatus}
						<p style="margin: 0; font-size: 0.85rem; color: var(--blue, #60a5fa);">{aiStatus}</p>
					{/if}
					{#if aiSteps.length > 0}
						<div class="cmdk-ai-steps">
							{#each aiSteps as s}
								<div class="cmdk-ai-step" class:err={!s.ok}>
									<span>{s.ok ? '✓' : '✕'} <code>{s.tool}</code></span>
									{#if s.summary}<span class="muted" style="margin-left: 6px;">{s.summary}</span>{/if}
								</div>
							{/each}
						</div>
					{/if}
					{#if aiReply}
						<div class="cmdk-ai-reply">
							<Markdown text={aiReply} />
						</div>
					{:else if !aiRunning && !aiError}
						<p class="muted" style="margin: 0; font-size: 0.88rem;">
							Try: “Create 3 subteams Browser, Mobile, and Desktop in Product Design”, “What tasks are overdue for Hardware?”, or “Add a task for Anand to finalize API routing by Friday”.
						</p>
					{/if}
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.cmdk-backdrop {
		position: fixed;
		inset: 0;
		z-index: 10100;
		background: rgba(0, 0, 0, 0.58);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: flex-start;
		justify-content: center;
		padding: min(12vh, 96px) 16px 24px;
	}
	.cmdk-modal {
		width: min(680px, 100%);
		border-radius: 16px;
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 35%, var(--line));
		background: var(--surface);
		box-shadow: 0 24px 64px rgba(0, 0, 0, 0.7);
		overflow: hidden;
		display: flex;
		flex-direction: column;
	}
	.cmdk-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 10px 14px;
		border-bottom: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 65%, var(--bg));
	}
	.cmdk-tabs {
		display: inline-flex;
		padding: 2px;
		gap: 2px;
	}
	.cmdk-tabs button {
		border: 0;
		background: transparent;
		color: var(--muted);
		font: 600 0.8rem/1.2 var(--sans);
		padding: 5px 11px;
		border-radius: 7px;
		cursor: pointer;
	}
	.cmdk-tabs button.active {
		background: var(--raised);
		color: var(--fg);
	}
	.cmdk-input-row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 14px;
		border-bottom: 1px solid var(--line);
	}
	.cmdk-input-row input {
		flex: 1 1 auto;
		min-width: 0;
		border: 0;
		background: transparent;
		font-size: 1rem;
		padding: 4px 2px;
		outline: none;
		box-shadow: none;
	}
	.cmdk-list {
		max-height: 420px;
		overflow-y: auto;
		padding: 6px;
		display: flex;
		flex-direction: column;
	}
	.cmdk-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		width: 100%;
		text-align: left;
		padding: 9px 12px;
		border: 0;
		border-radius: 9px;
		background: transparent;
		color: var(--fg);
		cursor: pointer;
	}
	.cmdk-item.active,
	.cmdk-item:hover {
		background: color-mix(in srgb, var(--blue, #60a5fa) 16%, var(--raised));
	}
	.cmdk-item-main {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.cmdk-item-title {
		font-weight: 600;
		font-size: 0.92rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.cmdk-item-sub {
		font-size: 0.78rem;
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.cmdk-badge {
		flex-shrink: 0;
		font-size: 0.72rem;
		font-weight: 600;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--raised);
		color: var(--muted);
		border: 1px solid var(--line);
	}
	.cmdk-empty {
		margin: 0;
		padding: 16px 12px;
		font-size: 0.88rem;
		color: var(--muted);
	}
	.cmdk-ai-body {
		padding: 14px 16px 18px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		max-height: 420px;
		overflow-y: auto;
	}
	.cmdk-ai-steps {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.cmdk-ai-step {
		font-size: 0.76rem;
		padding: 3px 8px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--good, #34d399) 14%, var(--surface));
		color: var(--good, #34d399);
		border: 1px solid color-mix(in srgb, var(--good, #34d399) 30%, var(--line));
	}
	.cmdk-ai-step.err {
		background: color-mix(in srgb, var(--bad, #f87171) 14%, var(--surface));
		color: var(--bad, #f87171);
	}
	.cmdk-ai-reply {
		font-size: 0.94rem;
		line-height: 1.55;
	}
</style>
