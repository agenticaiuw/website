<script lang="ts">
	import { submitOnSelect } from '$lib/actions.js';
	import { BOARD_STATUSES, type BoardStatus } from '$lib/board';

	let { action, status, title, version = undefined, back }: { action: string; status: BoardStatus; title: string; version?: number; back: string } = $props();
	const shownStatus = $derived(status === 'in_progress' ? 'open' : status);
</script>

<form method="post" {action} class="board-move" data-board-move use:submitOnSelect>
	<input type="hidden" name="back" value={back} />
	{#if version !== undefined}<input type="hidden" name="version" value={version} />{/if}
	<span class={shownStatus === 'done' ? 'done-stage-control' : undefined}>
		{#if shownStatus === 'done'}<span class="tick on done-mark" role="img" aria-label="Done" title="Done"></span>{/if}
		<select name="status" aria-label="Stage for {title}{shownStatus === 'done' ? ' (Done)' : ''}" title={shownStatus === 'done' ? 'Change task stage' : undefined}>
			{#each BOARD_STATUSES as [value, label]}<option {value} selected={shownStatus === value}>{label}</option>{/each}
		</select>
	</span>
	<button class="btn small js-hide">Move</button>
</form>
