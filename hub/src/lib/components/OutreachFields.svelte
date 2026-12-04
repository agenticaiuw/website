<script lang="ts">
	import Field from '$lib/components/Field.svelte';
	import type { Outreach, OutreachOptions } from '$lib/server/outreach';

	/** Clean, minimal outreach fields — no bloated CRM clutter or oversimplified org statuses. */
	let { options, row = undefined }: { options: OutreachOptions; row?: Partial<Outreach>; compact?: boolean } = $props();
	const v = (k: keyof Outreach) => String(row?.[k] ?? '');
</script>

<div class="field-pair">
	<Field label="Title"><input name="organization" maxlength={200} placeholder="Grant, department, company, or contact" value={v('organization')} /></Field>
	<Field label="Contact person"><input name="name" maxlength={200} placeholder="Optional person name" value={v('name')} /></Field>
</div>
<div class="field-pair">
	<Field label="Email(s)"><input type="text" name="email" maxlength={200} placeholder="e.g. name@wisc.edu" value={v('email')} /></Field>
	<Field label="Link"><input name="link" maxlength={500} placeholder="Optional URL" value={v('link')} /></Field>
</div>
<div class="field-pair">
	<Field label="Kind"><input name="kind" list="outreach-kinds" maxlength={80} placeholder="e.g. Grant, Faculty, Corporate" value={v('kind')} /></Field>
	<Field label="Amount / value"><input name="amount" maxlength={120} placeholder="e.g. $1,000" value={v('amount')} /></Field>
</div>
<Field label="Outcome / summary"><textarea name="outcome" rows={2} maxlength={1000} placeholder="What happened, current context, or next steps">{v('outcome')}</textarea></Field>
<Field label="Notes"><textarea name="notes" rows={4} maxlength={5000} placeholder="Key details, next steps, links…">{v('notes')}</textarea></Field>

<!-- Preserve legacy columns without cluttering the form -->
<input type="hidden" name="status" value={v('status')} />
<input type="hidden" name="region" value={v('region')} />
<input type="hidden" name="phone" value={v('phone')} />
<input type="hidden" name="priority" value={v('priority')} />
<input type="hidden" name="owner" value={v('owner')} />
<input type="hidden" name="purpose" value={v('purpose')} />
<input type="hidden" name="source" value={v('source')} />

<datalist id="outreach-kinds">{#each options.kinds as x (x)}<option value={x}></option>{/each}</datalist>
