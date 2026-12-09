<script lang="ts">
	import { backdropClose, opensDialog } from '$lib/actions.js';
	import type { RosterMember, Subteam } from '$lib/types';
	import Field from './Field.svelte';

	let { root, subteams, members, subRoster, editable }: {
		root: string; subteams: Subteam[]; members: RosterMember[]; subRoster: { subteam_id: number; member_id: number }[]; editable: boolean;
	} = $props();
	const visible = $derived(subteams.filter((s) => !s.archived || editable));
	const onSubteam = (s: Subteam) => members.filter((m) => subRoster.some((r) => r.subteam_id === s.id && r.member_id === m.id));
</script>

{#if visible.length || editable}
	<section class="subteams-section" aria-label="Subteams">
		<div class="subteams-heading">
			{#if visible.length}<h2 id="subteams-heading" class="section-title">Subteams</h2>{/if}
			{#if editable}<button type="button" class="btn small" aria-haspopup="dialog" aria-controls="new-subteam" use:opensDialog={'new-subteam'}>Add subteam</button>{/if}
		</div>
		{#if visible.length}
			<div class="teams">
				{#each visible as s (s.id)}
					{@const list = onSubteam(s)}
					{@const dlgId = `subteam-card-${s.id}-members`}
					<section class="card team" class:inactive={s.archived}>
						<header class="team-head">
							<div>
								<h2><a class="team-card-link" href="{root}/subteams/{s.id}">{s.name}</a></h2>
								{#if s.description}<p>{s.description}</p>{/if}{#if s.archived}<p>Archived</p>{/if}
							</div>
						</header>
						<div class="team-actions">
							<div class="members-control">
								<button type="button" class="btn small" aria-haspopup="dialog" aria-controls={dlgId} use:opensDialog={dlgId}>Members ({list.length})</button>
								<dialog id={dlgId} class="members-dialog" aria-labelledby="{dlgId}-title" use:backdropClose>
									<div class="members-dialog-content">
										<header><h2 id="{dlgId}-title">{s.name} members</h2><form method="dialog"><button class="btn small">Close</button></form></header>
										{#if list.length}
											<ul class="team-members">
												{#each list as m}
													<li>
														<a href="/people/{m.id}">{m.name}</a>
														{#if m.title}<span class="muted team-title">{m.title}</span>{/if}
														{#if m.role === 'exec'}<span class="tag exec">Exec</span>{:else if m.is_lead}<span class="tag lead">Lead</span>{/if}
														<span class="hint">{m.available_hours == null ? 'Hours not set' : `${m.available_hours} h/week`}</span>
														{#if m.can_manage_page && m.role !== 'exec'}<span class="tag">Page editor</span>{/if}
													</li>
												{/each}
											</ul>
										{:else}<p class="empty">No members yet.</p>{/if}
									</div>
								</dialog>
							</div>
						</div>
					</section>
				{/each}
			</div>
		{/if}
		{#if editable}
			<dialog id="new-subteam" class="members-dialog" aria-labelledby="new-subteam-title" use:backdropClose>
				<div class="members-dialog-content stack">
					<header><h2 id="new-subteam-title">Add subteam</h2><form method="dialog"><button class="btn small">Close</button></form></header>
					<form class="stack" method="post" action="{root}?/addSubteam">
						<Field label="Subteam name"><input name="name" maxlength={100} required /></Field>
						<div><button class="btn small primary">Create subteam</button></div>
					</form>
				</div>
			</dialog>
		{/if}
	</section>
{/if}
