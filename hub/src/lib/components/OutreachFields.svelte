<script lang="ts">
	import Field from '$lib/components/Field.svelte';
	import type { Outreach, OutreachOptions } from '$lib/server/outreach';

	/** Clean, minimal outreach fields — no bloated CRM clutter. */
	let { options, row = undefined }: { options: OutreachOptions; row?: Partial<Outreach>; compact?: boolean } = $props();
	const v = (k: keyof Outreach) => String(row?.[k] ?? '');
	const lists: [string, string[]][] = $derived([
		['outreach-kinds', options.kinds],
		['outreach-statuses', options.statuses]
	]);
</script>

<div class="field-pair">
	<Field label="Title"><input name="organization" maxlength={200} placeholder="Grant, department, company, or contact" value={v('organization')} /></Field>
	<Field label="Contact person"><input name="name" maxlength={200} placeholder="Optional person name" value={v('name')} /></Field>
</div>
<div class="field-pair">
	<Field label="Email(s)"><input type="text" name="email" maxlength={200} placeholder="e.g. name@wisc.edu" value={v('email')} /></Field>
	<Field label="Link"><input name="link" maxlength={500} placeholder="Optional URL" value={v('link')} /></Field>
</div>
<div class="field-triple">
	<Field label="Status"><input name="status" list="outreach-statuses" maxlength={80} placeholder="e.g. Applied, Approved" value={v('status')} /></Field>
	<Field label="Amount / value"><input name="amount" maxlength={120} placeholder="e.g. $1,000" value={v('amount')} /></Field>
	<Field label="Kind"><input name="kind" list="outreach-kinds" maxlength={80} placeholder="e.g. Grant, Faculty" value={v('kind')} /></Field>
</div>
<Field label="Outcome"><textarea name="outcome" rows={2} maxlength={1000} placeholder="What happened after applying or meeting">{v('outcome')}</textarea></Field>
<Field label="Notes"><textarea name="notes" rows={4} maxlength={5000} placeholder="Key details, next steps, links…">{v('notes')}</textarea></Field>

<!-- Preserve legacy columns without cluttering the form -->
<input type="hidden" name="region" value={v('region')} />
<input type="hidden" name="phone" value={v('phone')} />
<input type="hidden" name="priority" value={v('priority')} />
<input type="hidden" name="owner" value={v('owner')} />
<input type="hidden" name="purpose" value={v('purpose')} />
<input type="hidden" name="source" value={v('source')} />

{#each lists as [id, values] (id)}
	<datalist {id}>{#each values as x (x)}<option value={x}></option>{/each}</datalist>
{/each}

<style>
	.field-triple {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 12px;
	}
	@media (max-width: 640px) {
		.field-triple {
			grid-template-columns: 1fr;
		}
	}
</style>
