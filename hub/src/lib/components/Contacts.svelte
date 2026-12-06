<script lang="ts">
	import { page } from '$app/state';
	import { submitOnSelect } from '$lib/actions.js';
	import type { BulkField, ContactsSection, Outreach } from '$lib/server/outreach';
	import Empty from './Empty.svelte';
	import OutreachFields from './OutreachFields.svelte';

	/** Grants, funding applications, meetings, and external contacts on the Business team's page. */
	let { data, root }: { data: ContactsSection; root: string } = $props();
	const f = $derived(data.filter);
	const filtered = $derived(!!(f.q || f.scope || f.kind));

	type ViewMode = 'priority' | 'all';
	let viewMode = $state<ViewMode>('priority');
	$effect(() => {
		const param = page.url.searchParams.get('contact_view');
		if (param === 'all' || param === 'priority') viewMode = param;
	});

	type ContactRow = ContactsSection['rows'][number];
	const isGrant = (r: ContactRow) => (r.kind ?? '').toLowerCase() === 'grant' || !!(r.amount ?? '').trim() || (r.requests?.length ?? 0) > 0;
	const hasOutcome = (r: ContactRow) => {
		if (r.priority === 'Focus') return true;
		if (r.priority === 'Archive') return false;
		return (
			isGrant(r) ||
			!!(r.outcome ?? '').trim() ||
			(r.people?.length ?? 0) > 0 ||
			!!r.hasActivity ||
			['confirmed', 'approved', 'applied', 'in progress', 'waiting', 'denied', 'redirected', 'no response', 'met', 'partial', 'mixed'].includes((r.status ?? '').toLowerCase())
		);
	};

	const outcomeRows = $derived(data.rows.filter(hasOutcome));

	const displayedRows = $derived(viewMode === 'priority' ? outcomeRows : data.rows);

	const selectedRows = $derived(displayedRows.filter((r) => selectedSet.has(r.id)));
	const anySelectedUnfocused = $derived(selectedRows.some((r) => !hasOutcome(r)));
	const anySelectedFocused = $derived(selectedRows.some((r) => hasOutcome(r)));

	function statusTone(status: string): string {
		const s = (status ?? '').toLowerCase();
		if (s.includes('partial') || s.includes('mixed')) return 'warn';
		if (s.includes('confirm') || s.includes('approv') || s.includes('won') || s.includes('funded')) return 'good';
		if (s.includes('denied') || s.includes('said no') || s.includes('reject')) return 'bad';
		if (s.includes('applied') || s.includes('progress') || s.includes('met')) return 'blue';
		if (s.includes('wait') || s.includes('redirect') || s.includes('no response')) return 'warn';
		return '';
	}

	let selectMode = $state(false);
	let selected = $state<number[]>([]);
	let lastIndex = $state<number | null>(null);
	let bulkField = $state<BulkField>('kind');
	let bulkValue = $state('');

	const visibleIds = $derived(displayedRows.map((r) => r.id));
	const selectedSet = $derived(new Set(selected));
	const activeSelected = $derived(visibleIds.filter((id) => selectedSet.has(id)));
	const selecting = $derived(selectMode || activeSelected.length > 0);
	const allSelected = $derived(visibleIds.length > 0 && activeSelected.length === visibleIds.length);
	const someSelected = $derived(activeSelected.length > 0 && activeSelected.length < visibleIds.length);

	const bulkOptions = $derived.by(() => {
		if (bulkField === 'scope') return data.options.scopes;
		if (bulkField === 'status') return data.options.statuses;
		if (bulkField === 'priority') return data.options.priorities;
		if (bulkField === 'kind') return data.options.kinds;
		if (bulkField === 'owner') return data.options.owners;
		return data.options.regions;
	});

	function toggleAll(checked: boolean) {
		selected = checked ? [...visibleIds] : [];
		lastIndex = null;
	}

	function toggleRow(id: number, index: number, checked: boolean, shiftKey: boolean) {
		const next = new Set(activeSelected);
		if (shiftKey && lastIndex !== null) {
			const [from, to] = [Math.min(lastIndex, index), Math.max(lastIndex, index)];
			for (let i = from; i <= to; i++) {
				if (checked) next.add(visibleIds[i]);
				else next.delete(visibleIds[i]);
			}
		} else if (checked) {
			next.add(id);
		} else {
			next.delete(id);
		}
		selected = [...next];
		lastIndex = index;
	}

	function handleRowClick(e: MouseEvent, id: number, index: number) {
		if (!selecting) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest('input[type="checkbox"]')) return;
		e.preventDefault();
		toggleRow(id, index, !selectedSet.has(id), e.shiftKey);
	}

	function clearSelection() {
		selected = [];
		lastIndex = null;
		selectMode = false;
	}
</script>

<section class="stack" id="contacts">
	<div class="contacts-head">
		<h2 class="section-title" style="margin: 0;">Outreach <span class="count">{displayedRows.length}</span></h2>
		<div class="contacts-head-actions">
			<div class="seg view-switch" role="group" aria-label="Filter view">
				<button type="button" class:active={viewMode === 'priority'} onclick={() => (viewMode = 'priority')}>
					Priority ({outcomeRows.length})
				</button>
				<button type="button" class:active={viewMode === 'all'} onclick={() => (viewMode = 'all')}>
					All ({filtered ? data.rows.length : data.total})
				</button>
			</div>
			{#if displayedRows.length > 0}
				<button
					type="button"
					class="btn small ghost select-toggle"
					class:active={selecting}
					onclick={() => (selecting ? clearSelection() : (selectMode = true))}
				>
					{selecting ? 'Done' : 'Select'}
				</button>
			{/if}
		</div>
	</div>
	<p class="muted small" style="margin: 0;">UW offices, grants, clubs, companies, and external contacts. Only execs and the Business team see this.</p>
	<form class="toolbar" method="get" action={root} use:submitOnSelect>
		<input type="hidden" name="tab" value="contacts" />
		<input type="hidden" name="contact_view" value={viewMode} />
		<select name="contact_scope" aria-label="Scope">
			<option value="" selected={!f.scope}>All (UW &amp; External)</option>
			<option value="UW" selected={f.scope === 'UW'}>Internal (UW)</option>
			<option value="External" selected={f.scope === 'External'}>External</option>
		</select>
		<select name="contact_kind" aria-label="Type">
			<option value="" selected={!f.kind}>All types</option>
			{#each data.options.kinds as k (k)}<option value={k} selected={f.kind === k}>{k}</option>{/each}
		</select>
		<input type="search" name="contact_q" value={f.q} placeholder={viewMode === 'priority' ? 'Search priority outreach…' : 'Search all outreach…'} aria-label="Search outreach" />
		<button class="btn js-hide">Filter</button>
	</form>
	{#if filtered}<p class="muted small">{displayedRows.length} matching in {viewMode === 'priority' ? 'Priority' : 'All'}</p>{/if}
	{#if selecting}
		<div class="bulk-bar card" role="region" aria-label="Bulk actions">
			<div class="bulk-meta">
				<label class="bulk-all-check">
					<input
						type="checkbox"
						aria-label="Select all"
						checked={allSelected}
						indeterminate={someSelected}
						onchange={(e) => toggleAll(e.currentTarget.checked)}
					/>
					<strong>{activeSelected.length ? `${activeSelected.length} selected` : 'Click any row to select'}</strong>
				</label>
				{#if activeSelected.length > 0}
					<button type="button" class="link-btn small muted" onclick={() => { selected = []; lastIndex = null; }}>Clear</button>
				{/if}
			</div>
			{#if activeSelected.length > 0}
				<div class="bulk-actions-wrap">
					{#if anySelectedUnfocused}
						<form method="post" action="/outreach?/bulkUpdate" style="display: contents;">
							{#each activeSelected as id (id)}<input type="hidden" name="id" value={id} />{/each}
							{#if f.q}<input type="hidden" name="contact_q" value={f.q} />{/if}
							{#if f.scope}<input type="hidden" name="contact_scope" value={f.scope} />{/if}
							{#if f.kind}<input type="hidden" name="contact_kind" value={f.kind} />{/if}
							<input type="hidden" name="contact_view" value={viewMode} />
							<input type="hidden" name="field" value="priority" />
							<input type="hidden" name="value" value="Focus" />
							<button class="btn small primary">Move to priority</button>
						</form>
					{/if}
					{#if anySelectedFocused}
						<form method="post" action="/outreach?/bulkUpdate" style="display: contents;">
							{#each activeSelected as id (id)}<input type="hidden" name="id" value={id} />{/each}
							{#if f.q}<input type="hidden" name="contact_q" value={f.q} />{/if}
							{#if f.scope}<input type="hidden" name="contact_scope" value={f.scope} />{/if}
							{#if f.kind}<input type="hidden" name="contact_kind" value={f.kind} />{/if}
							<input type="hidden" name="contact_view" value={viewMode} />
							<input type="hidden" name="field" value="priority" />
							<input type="hidden" name="value" value="Archive" />
							<button class="btn small">Remove from priority</button>
						</form>
					{/if}
				</div>
				<form class="bulk-form" method="post" action="/outreach?/bulkUpdate">
					{#each activeSelected as id (id)}
						<input type="hidden" name="id" value={id} />
					{/each}
					{#if f.q}<input type="hidden" name="contact_q" value={f.q} />{/if}
					{#if f.scope}<input type="hidden" name="contact_scope" value={f.scope} />{/if}
					{#if f.kind}<input type="hidden" name="contact_kind" value={f.kind} />{/if}
					<input type="hidden" name="contact_view" value={viewMode} />
					<select name="field" aria-label="Field to update" bind:value={bulkField} onchange={() => (bulkValue = '')}>
						<option value="scope">Internal / External</option>
						<option value="kind">Type</option>
					</select>
					<input
						name="value"
						bind:value={bulkValue}
						list="bulk-outreach-values"
						placeholder={bulkField === 'scope' ? 'UW or External' : 'New type'}
						aria-label="New value"
						autocomplete="off"
					/>
					<datalist id="bulk-outreach-values">
						{#each bulkOptions as opt (opt)}<option value={opt}></option>{/each}
					</datalist>
					<button class="btn small primary">Update</button>
					<button
						class="btn small danger"
						formaction="/outreach?/bulkDelete"
						onclick={(e) => {
							const n = activeSelected.length;
							if (!confirm(`Delete ${n} selected ${n === 1 ? 'entry' : 'entries'}? You can restore them from Edit history.`)) e.preventDefault();
						}}
					>
						Delete
					</button>
				</form>
			{/if}
		</div>
	{/if}
	{#if displayedRows.length}
		<div class="table-wrap contacts-table-wrap">
			<table class="table contacts-table">
				<thead>
					<tr>
						{#if selecting}
							<th class="select-col">
								<input
									type="checkbox"
									aria-label="Select all"
									checked={allSelected}
									indeterminate={someSelected}
									onchange={(e) => toggleAll(e.currentTarget.checked)}
								/>
							</th>
						{/if}
						<th class="name-col">Name</th>
						<th class="wide-only">Notes</th>
						<th class="wide-only kind-col">Type</th>
					</tr>
				</thead>
				<tbody>
					{#each displayedRows as r, i (r.id)}
						<tr
							class:selectable={selecting}
							class:selected={selectedSet.has(r.id)}
							onclick={(e) => handleRowClick(e, r.id, i)}
						>
							{#if selecting}
								<td class="select-col">
									<input
										type="checkbox"
										aria-label="Select {r.organization || r.name}"
										checked={selectedSet.has(r.id)}
										onclick={(e) => toggleRow(r.id, i, e.currentTarget.checked, e.shiftKey)}
									/>
								</td>
							{/if}
							<td>
								<a href="/outreach/{r.id}">{r.organization || r.name}</a>
								{#if r.amount}<span class="tag amount-tag">{r.amount}</span>{/if}
								{#if r.requests?.length}
									<div class="status-pill-group" style="margin-top: 4px;">
										{#each r.requests as req (req.id)}
											<span class="pill status-pill {statusTone(req.status)}" title={req.title}>
												{[req.title, req.amount, req.status].filter(Boolean).join(' · ')}
											</span>
										{/each}
									</div>
								{/if}
								{#if r.organization && (r.people?.length || r.name)}
									<div class="muted small">
										{[r.name, ...(r.people ?? []).map((p) => p.name)]
											.filter((n, idx, arr) => !!n && arr.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === idx)
											.join(', ')}
									</div>
								{/if}
								{#if r.outcome}<div class="mobile-outcome small">{r.outcome}</div>{/if}
							</td>
							<td class="wide-only outcome-col">
								{#if r.outcome}
									{r.outcome}
								{:else if r.notes}
									<span class="muted">{r.notes.slice(0, 140)}{r.notes.length > 140 ? '…' : ''}</span>
								{:else}
									<span class="muted">—</span>
								{/if}
							</td>
							<td class="wide-only type-cell">{[r.scope, r.kind].filter(Boolean).join(' · ') || '—'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{:else}
		<Empty>{filtered ? 'No contacts match.' : 'Nothing here yet.'}</Empty>
	{/if}
	<details class="card disclose">
		<summary>Add outreach</summary>
		<form method="post" action="/outreach?/add" class="stack">
			<OutreachFields options={data.options} />
			<div><button class="btn primary">Add</button></div>
		</form>
	</details>
</section>

<style>
	.contacts-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px 14px;
	}
	.contacts-head-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.select-toggle.active {
		color: var(--fg);
		background: var(--raised);
	}
	.view-switch {
		display: inline-flex;
		padding: 2px;
		gap: 2px;
	}
	.view-switch button {
		border: 0;
		background: transparent;
		color: var(--muted);
		font: 600 0.8rem/1.2 var(--sans);
		padding: 6px 10px;
		border-radius: 7px;
		cursor: pointer;
	}
	.view-switch button.active {
		background: var(--raised);
		color: var(--fg);
	}
	.amount-tag {
		margin-left: 6px;
		color: var(--good);
		border-color: color-mix(in srgb, var(--good) 40%, var(--line));
		background: color-mix(in srgb, var(--good-surface) 75%, transparent);
	}
	.status-pill {
		white-space: normal;
		max-width: 100%;
		overflow-wrap: anywhere;
		word-break: break-word;
		line-height: 1.3;
		text-align: left;
	}
	.status-pill.good {
		color: var(--good);
		border-color: color-mix(in srgb, var(--good) 45%, var(--line));
		background: var(--good-surface);
	}
	.status-pill.bad {
		color: var(--danger);
		border-color: var(--danger-border);
		background: var(--danger-surface);
	}
	.status-pill.blue {
		color: var(--blue);
		border-color: color-mix(in srgb, var(--blue) 45%, var(--line));
		background: var(--blue-surface);
	}
	.status-pill.warn {
		color: var(--warn);
		border-color: color-mix(in srgb, var(--warn) 45%, var(--line));
		background: var(--warn-surface);
	}
	.contacts-table-wrap {
		overflow-x: hidden;
		max-width: 100%;
	}
	.contacts-table {
		table-layout: fixed;
		width: 100%;
	}
	.contacts-table td,
	.contacts-table th {
		overflow-wrap: anywhere;
		word-break: break-word;
	}
	.name-col {
		width: 32%;
	}
	.kind-col {
		width: 175px;
	}
	.type-cell {
		white-space: normal;
		line-height: 1.35;
		font-size: 13.5px;
	}
	.outcome-col {
		white-space: normal;
		line-height: 1.4;
		font-size: 13.5px;
		overflow-wrap: anywhere;
		word-break: break-word;
	}
	.mobile-outcome {
		display: none;
		margin-top: 4px;
		color: var(--muted);
		line-height: 1.35;
	}
	.select-col {
		width: 38px;
		padding-right: 0;
		vertical-align: middle;
	}
	tr.selectable {
		cursor: pointer;
		user-select: none;
	}
	tr.selectable:hover td {
		background: rgba(255, 255, 255, 0.04);
	}
	tr.selected td,
	tr.selectable.selected:hover td {
		background: color-mix(in srgb, var(--accent) 12%, transparent);
	}
	.bulk-all-check {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		cursor: pointer;
	}
	.bulk-all-check input {
		width: auto;
		margin: 0;
		accent-color: var(--accent, #c5050c);
	}
	.bulk-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px 14px;
		padding: 12px 14px;
	}
	.bulk-meta {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 14px;
		white-space: nowrap;
	}
	.bulk-actions-wrap {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.bulk-form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		flex: 1 1 320px;
		justify-content: flex-end;
	}
	.bulk-form select {
		width: auto;
		min-height: 32px;
		padding-top: 4px;
		padding-bottom: 4px;
		font-size: 14px;
	}
	.bulk-form input {
		width: auto;
		flex: 1 1 180px;
		max-width: 240px;
		min-height: 32px;
		padding-top: 4px;
		padding-bottom: 4px;
		font-size: 14px;
	}
	.status-pill-group {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	@media (max-width: 760px) {
		.wide-only {
			display: none;
		}
		.name-col {
			width: auto;
		}
		.mobile-outcome {
			display: block;
		}
		.bulk-form {
			justify-content: flex-start;
		}
		.bulk-form input {
			max-width: none;
		}
	}
</style>
