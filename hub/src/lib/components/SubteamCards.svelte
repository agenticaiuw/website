<script lang="ts">
	import { backdropClose, opensDialog } from '$lib/actions.js';
	import type { RosterMember, Subteam } from '$lib/types';
	import Field from './Field.svelte';

	let { root, subteams, members, subRoster, editable, stacked = false }: {
		root: string; subteams: Subteam[]; members: RosterMember[]; subRoster: { subteam_id: number; member_id: number }[]; editable: boolean; stacked?: boolean;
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
			<div class="teams" class:subteams-stacked={stacked}>
				{#each visible as s (s.id)}
					{@const list = onSubteam(s)}
					{@const leads = list.filter((m) => !!m.is_lead)}
					{@const dlgId = `subteam-card-${s.id}-members`}
					<section class="card team" class:inactive={s.archived}>
						<header class="team-head">
							<div>
								<h2><a class="team-card-link" href="{root}/subteams/{s.id}">{s.name}</a></h2>
								{#if leads.length}
									<p class="subteam-leads">
										{leads.length === 1 ? 'Lead:' : 'Leads:'}
										{#each leads as m, i (m.id)}{#if i}{', '}{/if}<a href="/people/{m.id}">{m.name}</a>{/each}
									</p>
								{/if}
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
														{#if m.available_hours != null}<span class="hint">{m.available_hours} h/wk</span>{/if}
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
						<Field label="Scope & responsibilities"><textarea name="description" maxlength={5000} rows={3}></textarea></Field>
						<div><button class="btn small primary">Create subteam</button></div>
					</form>
				</div>
			</dialog>
		{/if}
	</section>
{/if}

<style>
	.subteams-stacked { grid-template-columns: minmax(0, 1fr); }
	.subteam-leads { margin: 4px 0 0; font-size: 0.86rem; color: var(--muted); }
	.subteam-leads a { color: var(--fg); text-decoration: none; font-weight: 500; }
	.subteam-leads a:hover { text-decoration: underline; }
</style>
