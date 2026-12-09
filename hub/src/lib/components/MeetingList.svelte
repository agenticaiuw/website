<script lang="ts">
	import { formatDate, formatTimeRange } from '$lib/dates';
	import { teamNames } from '$lib/meetings';
	import type { MeetingRow } from '$lib/types';

	/** `updateDue`: meetings still waiting on the viewer's written update. */
	let {
		meetings,
		today,
		updateDue = [],
		hideTeam = false
	}: { meetings: MeetingRow[]; today: string; updateDue?: number[]; hideTeam?: boolean } = $props();

	/** Returns the team/audience label only when it adds new info not already in the meeting title. */
	function distinctScope(m: MeetingRow): string {
		if (hideTeam) return '';
		const raw = m.all_leads ? 'All Leads' : m.kind === 'event' ? 'Club event' : teamNames(m);
		if (!raw) return '';
		const titleLc = m.title.toLowerCase();
		const rawLc = raw.toLowerCase();
		if (titleLc.includes(rawLc)) return '';
		if (m.all_leads && /all[\s-]?leads?/i.test(m.title)) return '';
		// e.g. "Exec Weekly Meeting" already names "Exec Board"
		const firstWord = rawLc.split(/\s+/)[0];
		if (firstWord && firstWord.length >= 4 && titleLc.includes(firstWord)) return '';
		return raw;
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
			<li>
				<a href={due ? `/meetings/${m.id}?view=preparation#updates` : `/meetings/${m.id}`}>
					<span class="m-date">
						<b>{date}</b>
						<small>{day}</small>
					</span>
					<span class="m-body">
						<span class="m-title">{m.title}</span>
						{#if m.time || m.location || scope || due}
							<span class="m-meta">
								{#if m.time}<span class="m-time">{formatTimeRange(m.time, m.end_time)}</span>{/if}
								{#if scope}<span class="m-scope">{scope}</span>{/if}
								{#if m.location}<span class="m-loc" title={m.location}>{m.location}</span>{/if}
								{#if due}<span class="m-due">Write update</span>{/if}
							</span>
						{/if}
					</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}
