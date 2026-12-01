<script lang="ts">
	import type { RosterMember } from '$lib/types';
	import Empty from './Empty.svelte';
	import MembersDialog from './MembersDialog.svelte';
	import MemberTags from './MemberTags.svelte';

	/** A subteam's people in a dialog. */
	let { id, name, members }: { id: string; name: string; members: RosterMember[] } = $props();
</script>

<MembersDialog {id} {name} count={members.length}>
	{#if members.length}
		<ul class="team-members">
			{#each members as m}
				<li>
					<a href="/people/{m.id}">{m.name}</a> <MemberTags {m} />
					<span class="hint">{m.available_hours == null ? 'Hours not set' : `${m.available_hours} h/week`}</span>
					{#if m.can_manage_page && m.role !== 'exec'}<span class="tag">Page editor</span>{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<Empty>No members yet.</Empty>
	{/if}
</MembersDialog>
