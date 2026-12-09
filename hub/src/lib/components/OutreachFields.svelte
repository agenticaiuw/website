<script lang="ts">
	import Field from '$lib/components/Field.svelte';
	import type { Outreach, OutreachOptions } from '$lib/server/outreach';
	import { OUTREACH_TYPES_BY_SCOPE } from '$lib/ui';

	let { row = undefined }: { options?: OutreachOptions; row?: Partial<Outreach>; compact?: boolean } = $props();
	const v = (k: keyof Outreach) => String(row?.[k] ?? '');

	function inferScope(): 'UW' | 'External' {
		const raw = (row?.scope ?? '').trim().toLowerCase();
		if (raw === 'uw' || raw === 'internal') return 'UW';
		if (raw === 'external') return 'External';
		const k = (row?.kind ?? '').trim().toLowerCase();
		if (['uw', 'office / dept', 'club'].includes(k) || (row?.email ?? '').toLowerCase().includes('@wisc.edu')) return 'UW';
		return 'External';
	}

	let scope = $state<'UW' | 'External'>('UW');
	let kind = $state('');

	$effect(() => {
		scope = row ? inferScope() : 'UW';
		const k = (row?.kind ?? '').trim();
		kind = k === 'UW' ? 'Office / Dept' : k;
	});

	const availableTypes = $derived.by(() => {
		const base = [...OUTREACH_TYPES_BY_SCOPE[scope]];
		if (kind && !base.includes(kind)) base.push(kind);
		return base;
	});

	const combinedNotes = $derived([row?.outcome?.trim(), row?.notes?.trim()].filter(Boolean).join('\n\n'));

	function selectScope(next: 'UW' | 'External') {
		scope = next;
		if (kind && !OUTREACH_TYPES_BY_SCOPE[next].includes(kind)) kind = '';
	}
</script>

<Field label="Name">
	<input name="organization" maxlength={200} placeholder="Grant, office, company, club, or person" value={v('organization') || v('name')} required />
</Field>

<div class="field-pair">
	<Field label="Internal or external">
		<input type="hidden" name="scope" value={scope} />
		<div class="seg scope-seg" role="group" aria-label="Internal or external">
			<button type="button" class:active={scope === 'UW'} aria-pressed={scope === 'UW'} onclick={() => selectScope('UW')}>Internal (UW)</button>
			<button type="button" class:active={scope === 'External'} aria-pressed={scope === 'External'} onclick={() => selectScope('External')}>External</button>
		</div>
	</Field>
	<Field label="Type">
		<select name="kind" bind:value={kind}>
			<option value="">Choose type…</option>
			{#each availableTypes as t (t)}<option value={t}>{t}</option>{/each}
		</select>
	</Field>
</div>

<div class="field-pair">
	<Field label="Email(s)"><input type="text" name="email" maxlength={200} placeholder="e.g. name@wisc.edu" value={v('email')} /></Field>
	<Field label="Link"><input name="link" maxlength={500} placeholder="Optional URL" value={v('link')} /></Field>
</div>

{#if row?.amount}
	<Field label="Amount / value"><input name="amount" maxlength={120} placeholder="e.g. $1,000" value={v('amount')} /></Field>
{:else}
	<input type="hidden" name="amount" value="" />
{/if}
<Field label="Notes"><textarea name="notes" rows={4} maxlength={5000} placeholder="Context, details, next steps, links…">{combinedNotes}</textarea></Field>

{#each [['outcome', ''], ['name', row?.organization ? v('name') : ''], ['status', v('status')], ['region', v('region')], ['phone', v('phone')], ['owner', v('owner')], ['purpose', v('purpose')], ['source', v('source')]] as [k, val]}
	<input type="hidden" name={k} value={val} />
{/each}
{#if !row}
	<label class="focus-toggle-row"><input type="checkbox" name="priority" value="Focus" checked /><span>Show in Priority</span></label>
{:else}
	<input type="hidden" name="priority" value={v('priority')} />
{/if}

<style>
	.scope-seg { display: grid; grid-template-columns: 1fr 1fr; width: 100%; min-height: 40px; padding: 3px; gap: 3px; }
	.scope-seg button { border: 0; background: transparent; color: var(--muted); font: 600 0.88rem/1.2 var(--sans); padding: 7px 10px; border-radius: 999px; cursor: pointer; white-space: nowrap; }
	.scope-seg button.active { background: var(--raised); color: var(--fg); }
	.focus-toggle-row { display: inline-flex; align-items: center; gap: 8px; font-size: 0.9rem; color: var(--fg); cursor: pointer; }
	.focus-toggle-row input { width: auto; margin: 0; accent-color: var(--accent, #c5050c); }
</style>
