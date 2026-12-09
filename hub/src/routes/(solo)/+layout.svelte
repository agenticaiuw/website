<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';

	let { children }: { children: Snippet } = $props();
</script>

{#if page.url.searchParams.get('screen') === '1'}
	{@render children()}
{:else}
	<main class="solo">
		<a href="/" class="brand">
			<img src="/badge.svg" alt="" width="38" height="36" />
			<span class="brand-text">The <span class="brand-hub">Hub</span></span>
		</a>
		<img class="solo-badge" src="/badge-wave.svg" alt="" width="116" height="106" />
		<div class="card solo-card">{@render children()}</div>
	</main>
{/if}
