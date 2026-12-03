<script lang="ts">
	import PageHead from '$lib/components/PageHead.svelte';
	import PostButton from '$lib/components/PostButton.svelte';
	import Fields from '$lib/components/OutreachFields.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const r = $derived(data.row);
	const sub = $derived([r.organization && r.name, r.kind, r.region].filter(Boolean).join(' · '));

	let formEl: HTMLFormElement | null = $state(null);
	let saveStatus = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
	let saveTimer: ReturnType<typeof setTimeout> | null = null;

	async function autosave() {
		if (!formEl) return;
		saveStatus = 'saving';
		try {
			const res = await fetch('?/save', {
				method: 'POST',
				body: new FormData(formEl),
				headers: { accept: 'application/json' }
			});
			saveStatus = res.ok ? 'saved' : 'error';
		} catch {
			saveStatus = 'error';
		}
	}

	function scheduleAutosave() {
		saveStatus = 'idle';
		if (saveTimer) clearTimeout(saveTimer);
		saveTimer = setTimeout(() => {
			void autosave();
		}, 600);
	}
</script>

<PageHead eyebrow="Grants & Contacts" title={r.organization || r.name} sub={sub || false}>
	{#snippet actions()}
		{#if saveStatus === 'saving'}
			<span class="muted small" style="align-self: center;">Saving…</span>
		{:else if saveStatus === 'saved'}
			<span class="muted small" style="align-self: center;">Saved</span>
		{:else if saveStatus === 'error'}
			<span class="bad small" style="align-self: center;">Save failed</span>
		{/if}
		<a class="btn ghost" href="/outreach">Back</a>
		<PostButton action="?/delete" label="Delete" cls="btn danger" confirm="Delete this contact? This can't be undone." />
	{/snippet}
</PageHead>

<div class="outreach-edit-wrap stack">
	{#if r.email || data.href}
		<div class="outreach-quick-links">
			{#if r.email}<a href="mailto:{r.email}">{r.email}</a>{/if}
			{#if data.href}<a href={data.href} target="_blank" rel="noopener noreferrer">{data.href} ↗</a>{/if}
		</div>
	{/if}
	<form
		bind:this={formEl}
		method="post"
		action="?/save"
		class="card stack"
		oninput={scheduleAutosave}
		onchange={scheduleAutosave}
	>
		<Fields options={data.options} row={r} />
		<div style="display: flex; align-items: center; gap: 10px;">
			<button class="btn primary">Save</button>
			<span class="muted small">Changes also autosave as you type.</span>
		</div>
	</form>
</div>

<style>
	.outreach-edit-wrap {
		max-width: 720px;
	}
	.outreach-quick-links {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 16px;
		font-size: 0.9rem;
	}
</style>
