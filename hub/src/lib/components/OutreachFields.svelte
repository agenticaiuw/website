<script lang="ts">
	import Field from '$lib/components/Field.svelte';
	import type { Outreach, OutreachOptions } from '$lib/server/outreach';

	/** Clean, compact outreach fields: essentials on top, optional metadata tucked into "More details". */
	let { options, row = undefined, compact = true }: { options: OutreachOptions; row?: Partial<Outreach>; compact?: boolean } = $props();
	const v = (k: keyof Outreach) => String(row?.[k] ?? '');
	const lists: [string, string[]][] = $derived([
		['outreach-kinds', options.kinds],
		['outreach-regions', options.regions],
		['outreach-statuses', options.statuses],
		['outreach-priorities', options.priorities],
		['outreach-owners', options.owners]
	]);
	const extraSummary = $derived(
		[v('kind'), v('region'), v('priority'), v('owner'), v('phone')].filter(Boolean).join(' · ')
	);
</script>

<div class="field-pair">
	<Field label="Title"><input name="organization" maxlength={200} placeholder="Grant, department, company, or contact" value={v('organization')} /></Field>
	<Field label="Contact person"><input name="name" maxlength={200} placeholder="Optional person name" value={v('name')} /></Field>
</div>
<Field label="Email(s)"><input type="text" name="email" maxlength={200} placeholder="e.g. name@wisc.edu (comma-separated for multiple)" value={v('email')} /></Field>
<div class="field-pair">
	<Field label="Status"><input name="status" list="outreach-statuses" maxlength={80} placeholder="e.g. Applied, Approved, Met" value={v('status')} /></Field>
	<Field label="Amount / value"><input name="amount" maxlength={120} placeholder="e.g. $1,000" value={v('amount')} /></Field>
</div>
<Field label="Outcome"><textarea name="outcome" rows={2} maxlength={1000} placeholder="What happened after applying or meeting">{v('outcome')}</textarea></Field>
<Field label="Notes"><textarea name="notes" rows={4} maxlength={5000} placeholder="Key details, next steps, links…">{v('notes')}</textarea></Field>

<details class="outreach-more" open={!compact}>
	<summary>
		<span>More details</span>
		{#if extraSummary}<span class="muted small"> · {extraSummary}</span>{/if}
	</summary>
	<div class="stack" style="margin-top: 12px;">
		<div class="field-pair">
			<Field label="Kind"><input name="kind" list="outreach-kinds" maxlength={80} value={v('kind')} /></Field>
			<Field label="Region"><input name="region" list="outreach-regions" maxlength={80} value={v('region')} /></Field>
		</div>
		<div class="field-pair">
			<Field label="Phone"><input type="tel" name="phone" maxlength={60} value={v('phone')} /></Field>
			<Field label="Priority"><input name="priority" list="outreach-priorities" maxlength={40} value={v('priority')} /></Field>
		</div>
		<div class="field-pair">
			<Field label="Handled by"><input name="owner" list="outreach-owners" maxlength={100} value={v('owner')} /></Field>
			<Field label="Link"><input name="link" maxlength={500} value={v('link')} /></Field>
		</div>
		<Field label="Why we're reaching out"><input name="purpose" maxlength={500} value={v('purpose')} /></Field>
		<Field label="Source"><input name="source" maxlength={500} value={v('source')} /></Field>
	</div>
</details>

{#each lists as [id, values] (id)}
	<datalist {id}>{#each values as x (x)}<option value={x}></option>{/each}</datalist>
{/each}

<style>
	.outreach-more {
		border-top: 1px solid var(--line);
		padding-top: 12px;
	}
	.outreach-more summary {
		cursor: pointer;
		font-weight: 500;
		font-size: 0.92rem;
		color: var(--fg);
	}
</style>
