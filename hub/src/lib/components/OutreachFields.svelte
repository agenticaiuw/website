<script lang="ts">
	import Field from '$lib/components/Field.svelte';
	import type { Outreach, OutreachOptions } from '$lib/server/outreach';

	const TYPES_BY_SCOPE: Record<'UW' | 'External', readonly string[]> = {
		UW: ['Grant', 'Office / Dept', 'Club', 'Person'],
		External: ['Company', 'Grant', 'Club', 'Person']
	};

	/** Clean outreach fields: pick Internal (UW) vs External first, then Type. People belong in the People section. */
	let { options, row = undefined }: { options: OutreachOptions; row?: Partial<Outreach>; compact?: boolean } = $props();
	const v = (k: keyof Outreach) => String(row?.[k] ?? '');

	function inferScope(): 'UW' | 'External' {
		const raw = (row?.scope ?? '').trim().toLowerCase();
		if (raw === 'uw' || raw === 'internal') return 'UW';
		if (raw === 'external') return 'External';
		const k = (row?.kind ?? '').trim().toLowerCase();
		if (k === 'uw' || k === 'office / dept' || k === 'club') return 'UW';
		if ((row?.email ?? '').toLowerCase().includes('@wisc.edu')) return 'UW';
		return 'External';
	}

	let scope = $state<'UW' | 'External'>('UW');
	let kind = $state('');

	$effect(() => {
		scope = row ? inferScope() : 'UW';
		const existingKind = (row?.kind ?? '').trim();
		kind = existingKind === 'UW' ? 'Office / Dept' : existingKind;
	});

	const availableTypes = $derived.by(() => {
		const base = [...TYPES_BY_SCOPE[scope]];
		if (kind && !base.includes(kind)) base.push(kind);
		return base;
	});

	const combinedNotes = $derived(
		[row?.outcome?.trim(), row?.notes?.trim()].filter(Boolean).join('\n\n')
	);

	function selectScope(next: 'UW' | 'External') {
		scope = next;
		if (kind && !TYPES_BY_SCOPE[next].includes(kind)) {
			kind = '';
		}
	}
</script>

<Field label="Name">
	<input name="organization" maxlength={200} placeholder="Grant, office, company, club, or person" value={v('organization') || v('name')} required />
</Field>

<div class="field-pair">
	<Field label="Internal or external">
		<input type="hidden" name="scope" value={scope} />
		<div class="seg scope-seg" role="group" aria-label="Internal or external">
			<button type="button" class:active={scope === 'UW'} aria-pressed={scope === 'UW'} onclick={() => selectScope('UW')}>
				Internal (UW)
			</button>
			<button type="button" class:active={scope === 'External'} aria-pressed={scope === 'External'} onclick={() => selectScope('External')}>
				External
			</button>
		</div>
	</Field>
	<Field label="Type">
		<select name="kind" bind:value={kind}>
			<option value="">Choose type…</option>
			{#each availableTypes as t (t)}
				<option value={t}>{t}</option>
			{/each}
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

<!-- Preserve legacy columns without cluttering the form -->
<input type="hidden" name="outcome" value="" />
<input type="hidden" name="name" value={row?.organization ? v('name') : ''} />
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

<style>
	.scope-seg {
		display: grid;
		grid-template-columns: 1fr 1fr;
		width: 100%;
		min-height: 40px;
		padding: 3px;
		gap: 3px;
	}
	.scope-seg button {
		border: 0;
		background: transparent;
		color: var(--muted);
		font: 600 0.88rem/1.2 var(--sans);
		padding: 7px 10px;
		border-radius: 999px;
		cursor: pointer;
		white-space: nowrap;
	}
	.scope-seg button.active {
		background: var(--raised);
		color: var(--fg);
	}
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
