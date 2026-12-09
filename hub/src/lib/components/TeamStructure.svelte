<script lang="ts">
	import type { RosterMember, Subteam } from '$lib/types';
	import { splitTitles } from '$lib/ui';

	let {
		team,
		members,
		subteams,
		subRoster,
		root,
		showManageLink = false
	}: {
		team: { id: number; name: string; kind: string };
		members: RosterMember[];
		subteams: Subteam[];
		subRoster: { subteam_id: number; member_id: number }[];
		root: string;
		showManageLink?: boolean;
	} = $props();

	const activeSubteams = $derived(subteams.filter((s) => !s.archived));
	const execMembers = $derived.by(() =>
		[...members].sort(
			(a, b) =>
				Number(!!b.is_owner) - Number(!!a.is_owner) ||
				Number(/vice president/i.test(b.club_title || b.title)) - Number(/vice president/i.test(a.club_title || a.title)) ||
				a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
		)
	);
	const subteamPeople = (sid: number) => {
		const list = members.filter((m) => subRoster.some((r) => r.subteam_id === sid && r.member_id === m.id));
		return {
			leads: list.filter((m) => !!m.is_lead),
			others: list.filter((m) => !m.is_lead),
			total: list.length
		};
	};
</script>

{#if team.kind === 'exec' && execMembers.length > 0}
	<section class="card stack ts-card" id="board-roster">
		<header class="ts-head">
			<h2 class="section-title">Executive Board <span class="count">{execMembers.length}</span></h2>
			{#if showManageLink}<a class="link-btn small" href="{root}?tab=members">People →</a>{/if}
		</header>
		<ul class="ts-exec-list">
			{#each execMembers as m (m.id)}
				{@const titles = splitTitles(m.club_title || m.title)}
				<li class="ts-exec-row">
					<a class="ts-person" href="/people/{m.id}">{m.name}</a>
					{#if titles.length}<span class="ts-titles">{titles.join(' · ')}</span>{/if}
				</li>
			{/each}
		</ul>
	</section>
{:else if team.kind !== 'exec' && activeSubteams.length > 0}
	<section class="card stack ts-card" id="subteams">
		<header class="ts-head">
			<h2 class="section-title">Subteams <span class="count">{activeSubteams.length}</span></h2>
			<a class="link-btn small" href="{root}?tab=members">People →</a>
		</header>
		<ul class="ts-sub-list">
			{#each activeSubteams as s (s.id)}
				{@const people = subteamPeople(s.id)}
				<li class="ts-sub-item">
					<div class="ts-sub-top">
						<a class="ts-sub-name" href="{root}/subteams/{s.id}">{s.name}</a>
						{#if people.total > 0}<span class="count">{people.total}</span>{/if}
					</div>
					{#if people.total > 0}
						<p class="ts-sub-people">
							{#if people.leads.length}
								<span class="ts-role-label">{people.leads.length === 1 ? 'Lead:' : 'Leads:'}</span>
								{#each people.leads as m, i (m.id)}{#if i}{', '}{/if}<a href="/people/{m.id}">{m.name}</a>{/each}
							{/if}
							{#if people.leads.length && people.others.length}<span class="ts-sep" aria-hidden="true">·</span>{/if}
							{#if people.others.length}
								{#each people.others as m, i (m.id)}{#if i}{', '}{/if}<a href="/people/{m.id}">{m.name}</a>{/each}
							{/if}
						</p>
					{/if}
					{#if s.description.trim()}<p class="ts-sub-scope">{s.description.trim()}</p>{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.ts-card { gap: 12px; }
	.ts-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }
	.ts-head .section-title { margin: 0; }
	.ts-exec-list, .ts-sub-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
	.ts-exec-row { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 16px; padding: 9px 0; border-top: 1px solid var(--line); }
	.ts-exec-row:first-child { padding-top: 0; border-top: 0; }
	.ts-exec-row:last-child { padding-bottom: 0; }
	.ts-person { font-weight: 600; color: var(--fg); text-decoration: none; }
	.ts-person:hover { text-decoration: underline; }
	.ts-titles { font-size: 0.9rem; color: var(--muted); overflow-wrap: break-word; }
	.ts-sub-item { display: flex; flex-direction: column; gap: 5px; padding: 12px 0; border-top: 1px solid var(--line); }
	.ts-sub-item:first-child { padding-top: 0; border-top: 0; }
	.ts-sub-item:last-child { padding-bottom: 0; }
	.ts-sub-top { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.ts-sub-name { font-weight: 600; font-size: 0.98rem; color: var(--fg); text-decoration: none; }
	.ts-sub-name:hover { text-decoration: underline; }
	.ts-sub-people { margin: 0; font-size: 0.875rem; color: var(--muted); line-height: 1.45; }
	.ts-sub-people a { color: var(--fg); text-decoration: none; font-weight: 500; }
	.ts-sub-people a:hover { text-decoration: underline; }
	.ts-role-label { color: var(--muted); margin-right: 4px; }
	.ts-sep { margin: 0 7px; color: var(--line-strong); }
	.ts-sub-scope { margin: 0; font-size: 0.92rem; color: var(--muted); line-height: 1.5; white-space: pre-line; overflow-wrap: break-word; }
	@media (max-width: 520px) {
		.ts-exec-row { flex-direction: column; align-items: flex-start; gap: 2px; }
	}
</style>
