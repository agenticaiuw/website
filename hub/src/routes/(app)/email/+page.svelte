<script lang="ts">
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const g = $derived(data.sending?.google);
</script>

{#if data.sending && g}
	<div class="sending">
		{#if data.sending.dev}
			<p class="callout">Local dev mode: emails are written to this log and the terminal, not sent.</p>
		{:else if !data.sending.configured}
			<p class="flash err">Email isn't connected yet: the Worker has no EMAIL sending binding. Until it does, nothing is delivered.</p>
		{/if}
		<section class="card stack" id="google">
			<h2 class="section-title">Google Group</h2>
			{#if g.error}<p class="flash err">{g.error}</p>{/if}
			{#if !g.configured}
				<p class="muted small">The hub's Google sign-in client isn't set up yet, so website signups wait on the newsletter list.</p>
			{:else if g.connected}
				<p>Website newsletter signups are added to {g.group}{g.account ? `, signed in as ${g.account}` : ''}.</p>
				<p class="muted small">
					{#if g.members !== null}<strong>{g.members}</strong> members in the group · {/if}{g.added} new from website, {g.waiting} waiting.
				</p>
				<div><a class="btn" href="/google/connect" data-sveltekit-reload>Connect again</a></div>
			{:else}
				<p>Sign in with a Google account that owns or manages {g.group}, and the hub adds every website newsletter signup to it.</p>
				{#if g.waiting}<p class="muted small">{g.waiting} waiting.</p>{/if}
				<div><a class="btn primary" href="/google/connect" data-sveltekit-reload>Connect</a></div>
			{/if}
			{#if g.failed.length}
				<details class="disclose">
					<summary>Google refused {g.failed.length}</summary>
					<ul class="small">
						{#each g.failed as f (f.id)}<li><strong>{f.email}</strong>: {f.group_error}</li>{/each}
					</ul>
				</details>
			{/if}
		</section>
	</div>
{:else}
	<!-- Nothing picked yet: Outlook's empty reading pane. -->
	<div class="nothing" aria-hidden="true">
		<svg viewBox="0 0 24 24" width="56" height="56" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">
			<rect width="20" height="16" x="2" y="4" rx="2" />
			<path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
		</svg>
	</div>
{/if}

<style>
	.nothing {
		display: grid;
		place-items: center;
		min-height: 320px;
		height: 100%;
		color: var(--line-strong);
	}
	.sending {
		display: grid;
		gap: 12px;
	}
	.sending ul {
		margin: 0.5rem 0 0;
		padding-left: 1.1rem;
		overflow-wrap: anywhere;
	}
</style>
