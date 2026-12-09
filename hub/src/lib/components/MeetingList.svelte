<script lang="ts">
	import { formatDate, formatTimeRange } from '$lib/dates';
	import { stripTeamPrefix, teamNames, titleMentionsTeam } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';

	/** `updateDue`: meetings still waiting on the viewer's written update. */
	let {
		meetings,
		today,
		updateDue = [],
		hideTeam = false,
		stripTeam = ''
	}: { meetings: MeetingRow[]; today: string; updateDue?: number[]; hideTeam?: boolean; stripTeam?: string } = $props();

	function distinctScope(m: MeetingRow): string {
		if (hideTeam) return '';
		const raw = m.all_leads ? 'All Leads' : m.kind === 'event' ? 'Club event' : teamNames(m);
		return raw && !titleMentionsTeam(m.title, raw, !!m.all_leads) ? raw : '';
	}
</script>

{#if !meetings.length}
	<p class="empty">Nothing yet.</p>
{:else}
	<ul class="meetings">
		{#each meetings as m (m.id)}
			{@const [day, date] = formatDate(m.date, today).split(', ')}
			{@const due = updateDue.includes(m.id)}
			{@const scope = distinctScope(m)}
			{@const displayTitle = stripTeam ? stripTeamPrefix(m.title, stripTeam, !!m.all_leads) : m.title}
			<li>
				<a href={due ? `/meetings/${m.id}?view=preparation#updates` : `/meetings/${m.id}`}>
					<span class="m-date">
						<b>{date}</b>
						<small>{day}</small>
					</span>
					<span class="m-body">
						<span class="m-title">{displayTitle}</span>
						{#if m.time || scope || due}
							<span class="m-meta">
								{#if m.time}<span class="m-time">{formatTimeRange(m.time, m.end_time)}</span>{/if}
								{#if scope}<span class="m-scope">{scope}</span>{/if}
								{#if due}<span class="m-due">Write update</span>{/if}
							</span>
						{/if}
						{#if m.location}<span class="m-loc" title={m.location}>{m.location}</span>{/if}
					</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}
