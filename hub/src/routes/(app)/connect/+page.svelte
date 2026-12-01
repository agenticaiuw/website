<script lang="ts">
	import { enhance } from '$app/forms';
	import PageHead from '$lib/components/PageHead.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let busy = $state(false);
	let copied = $state(false);

	const prompt = $derived(
		form?.token
			? [
					`Connect me to the Agentic AI UW Hub as ${data.viewer.name}:`,
					'',
					`1. Add the MCP server "agenticaiuw-hub" using Streamable HTTP URL ${data.mcpUrl} with header "Authorization: Bearer ${form.token}".`,
					`2. Install the "hub" CLI from ${data.cliUrl} to ~/.local/bin/hub (chmod +x) and save {"url":"${data.hubUrl}","token":"${form.token}"} to ~/.config/agenticaiuw-hub/config.json (chmod 600).`,
					`3. Verify the connection by calling the "me" MCP tool or running "hub whoami".`
				].join('\n')
			: ''
	);

	async function copyPrompt(text = prompt) {
		if (!text) return;
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => (copied = false), 2500);
		} catch {}
	}
</script>

<PageHead title="MCP & CLI" sub="Paste one prompt into your AI agent to connect the Hub MCP server and CLI." />

<section class="card stack prompt-card">
	{#if prompt}
		<div class="bar">
			<button type="button" class="btn primary" onclick={() => copyPrompt()}>{copied ? 'Copied!' : 'Copy prompt'}</button>
			<span class="muted small">Paste this into Claude Code, Cursor, Codex, or Antigravity. Works for 60 days — treat it like a password.</span>
		</div>
		<pre class="prompt-box"><code>{prompt}</code></pre>
	{:else}
		<p class="muted">Creates a personal 60-day token for <strong>{data.viewer.name}</strong> and gives you one prompt to paste into your agent.</p>
		<form
			method="post"
			action="?/token"
			use:enhance={() => {
				busy = true;
				return async ({ result, update }) => {
					busy = false;
					await update();
					if (result.type === 'success' && typeof result.data?.token === 'string') {
						await copyPrompt();
					}
				};
			}}
		>
			<button class="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Get agent prompt'}</button>
		</form>
	{/if}
</section>

<style>
	.prompt-card {
		max-width: 48rem;
	}
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 14px;
	}
	.prompt-box {
		margin: 0;
		padding: 14px 16px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-sm);
		background: var(--bg);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font: 13.5px/1.55 var(--mono);
	}
	.prompt-box code {
		background: transparent;
		padding: 0;
		font: inherit;
	}
</style>
