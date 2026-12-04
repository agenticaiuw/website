<script lang="ts">
	import Field from '$lib/components/Field.svelte';
	import type { Outreach, OutreachOptions } from '$lib/server/outreach';

	/** Clean, minimal outreach fields — no bloated CRM clutter or oversimplified org statuses. */
	let { options, row = undefined }: { options: OutreachOptions; row?: Partial<Outreach>; compact?: boolean } = $props();
	const v = (k: keyof Outreach) => String(row?.[k] ?? '');
</script>

<div class="field-pair">
	<Field label="Name"><input name="organization" maxlength={200} placeholder="Grant, department, company, club, or person" value={v('organization')} /></Field>
	<Field label="Primary person"><input name="name" maxlength={200} placeholder="Optional — main person here" value={v('name')} /></Field>
</div>
<div class="field-pair">
	<Field label="Email(s)"><input type="text" name="email" maxlength={200} placeholder="e.g. name@wisc.edu" value={v('email')} /></Field>
	<Field label="Link"><input name="link" maxlength={500} placeholder="Optional URL" value={v('link')} /></Field>
</div>
<div class="field-pair">
	<Field label="Type"><input name="kind" list="outreach-kinds" maxlength={80} placeholder="Grant, UW, Company, Club, or Person" value={v('kind')} /></Field>
	<Field label="Amount / value"><input name="amount" maxlength={120} placeholder="e.g. $1,000" value={v('amount')} /></Field>
</div>
<Field label="Summary"><textarea name="outcome" rows={2} maxlength={1000} placeholder="What happened, current context, or next steps">{v('outcome')}</textarea></Field>
<Field label="Notes"><textarea name="notes" rows={4} maxlength={5000} placeholder="Key details, next steps, links…">{v('notes')}</textarea></Field>

<!-- Preserve legacy columns without cluttering the form -->
<input type="hidden" name="status" value={v('status')} />
<input type="hidden" name="region" value={v('region')} />
<input type="hidden" name="phone" value={v('phone')} />
{#if !row}
	<label class="focus-toggle-row">
		<input type="checkbox" name="priority" value="Focus" checked />
		<span>Show in Priority</span>
	</label>
{:else}
	<input type="hidden" name="priority" value={v('priority')} />
{/if}
<input type="hidden" name="owner" value={v('owner')} />
<input type="hidden" name="purpose" value={v('purpose')} />
<input type="hidden" name="source" value={v('source')} />

<datalist id="outreach-kinds">{#each options.kinds as x (x)}<option value={x}></option>{/each}</datalist>

<style>
	.focus-toggle-row {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 0.9rem;
		color: var(--fg);
		cursor: pointer;
	}
	.focus-toggle-row input {
		width: auto;
		margin: 0;
		accent-color: var(--accent, #c5050c);
	}
</style>
