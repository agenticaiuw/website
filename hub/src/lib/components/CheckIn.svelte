<script lang="ts">
	import { attendanceAutosave } from '$lib/actions.js';
	import type { AttendanceStatus } from '$lib/types';
	import Choice from './Choice.svelte';

	/**
	 * Where someone marks themselves here while a meeting is on. Picking an option saves it and
	 * comes back to `back`. `title` names the meeting on pages that aren't the meeting's own.
	 */
	let { id, status, back, title }: { id: number; status: AttendanceStatus | null; back: string; title?: string } = $props();
</script>

<form method="post" action="/meetings/{id}/check-in" class="card stack check-in" use:attendanceAutosave>
	<input type="hidden" name="back" value={back} />
	<div class="check-in-head">
		<strong>Your attendance</strong>
		{#if title}<a href="/meetings/{id}">{title}</a>{/if}
	</div>
	<!-- Nothing is picked until they've checked in, so tapping Here always saves. -->
	<Choice
		name="status"
		label="Check in"
		selected={status ?? ''}
		options={[
			['present', 'Here'],
			['late', 'Partial']
		]}
	/>
	<noscript><div><button class="btn small primary">Save check-in</button></div></noscript>
</form>
