<script lang="ts">
	import { submitOnSelect } from '$lib/actions.js';
	import type { BulkField, ContactsSection, Outreach } from '$lib/server/outreach';
	import Empty from './Empty.svelte';
	import OutreachFields from './OutreachFields.svelte';

	/** Grants, funding applications, meetings, and external contacts on the Business team's page. */
	let { data, root }: { data: ContactsSection; root: string } = $props();
	const f = $derived(data.filter);
	const filtered = $derived(!!(f.q || f.status || f.kind));

	type ViewMode = 'outcomes' | 'grants' | 'all';
	let viewMode = $state<ViewMode>('outcomes');

	type ContactRow = ContactsSection['rows'][number];
	const isGrant = (r: ContactRow) => (r.kind ?? '').toLowerCase() === 'grant' || !!(r.amount ?? '').trim() || (r.requests?.length ?? 0) > 0;
	const hasOutcome = (r: ContactRow) =>
		isGrant(r) ||
		!!(r.outcome ?? '').trim() ||
		['confirmed', 'approved', 'applied', 'in progress', 'waiting', 'denied', 'redirected', 'no response', 'met', 'partial', 'mixed'].includes((r.status ?? '').toLowerCase());

	const grantRows = $derived(data.rows.filter(isGrant));
	const outcomeRows = $derived(data.rows.filter(hasOutcome));

	const displayedRows = $derived.by(() => {
		if (filtered) return data.rows;
		if (viewMode === 'grants') return grantRows;
		if (viewMode === 'outcomes' && outcomeRows.length > 0) return outcomeRows;
		return data.rows;
	});

	function statusTone(status: string): string {
		const s = (status ?? '').toLowerCase();
		if (s.includes('partial') || s.includes('mixed')) return 'warn';
		if (s.includes('confirm') || s.includes('approv') || s.includes('won') || s.includes('funded')) return 'good';
		if (s.includes('denied') || s.includes('said no') || s.includes('reject')) return 'bad';
		if (s.includes('applied') || s.includes('progress') || s.includes('met')) return 'blue';
		if (s.includes('wait') || s.includes('redirect') || s.includes('no response')) return 'warn';
		return '';
	}

	const splitStatuses = (s: string) =>
		(s ?? '')
			.split(/[,;]+/)
			.map((x) => x.trim())
			.filter(Boolean);

	let selected = $state<number[]>([]);
	let lastIndex = $state<number | null>(null);
	let bulkField = $state<BulkField>('status');
	let bulkValue = $state('');

	const visibleIds = $derived(displayedRows.map((r) => r.id));
	const selectedSet = $derived(new Set(selected));
	const activeSelected = $derived(visibleIds.filter((id) => selectedSet.has(id)));
	const allSelected = $derived(visibleIds.length > 0 && activeSelected.length === visibleIds.length);
	const someSelected = $derived(activeSelected.length > 0 && activeSelected.length < visibleIds.length);

	const bulkOptions = $derived.by(() => {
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

	function clearSelection() {
		selected = [];
		lastIndex = null;
	}
</script>

<section class="stack" id="contacts">
	<div class="contacts-head">
		<h2 class="section-title" style="margin: 0;">Grants &amp; Contacts <span class="count">{displayedRows.length}</span></h2>
		{#if !filtered}
			<div class="seg view-switch" role="group" aria-label="Filter view">
				<button type="button" class:active={viewMode === 'outcomes'} onclick={() => (viewMode = 'outcomes')}>
					Grants &amp; outcomes ({outcomeRows.length})
				</button>
				<button type="button" class:active={viewMode === 'grants'} onclick={() => (viewMode = 'grants')}>
					Grants ({grantRows.length})
				</button>
				<button type="button" class:active={viewMode === 'all'} onclick={() => (viewMode = 'all')}>
					All contacts ({data.total})
				</button>
			</div>
		{/if}
	</div>
	<p class="muted small" style="margin: 0;">Track grants, funding applications, people we've met, and outcomes. Only execs and the Business team see this.</p>
	<form class="toolbar" method="get" action={root} use:submitOnSelect>
		<input type="hidden" name="tab" value="contacts" />
		<select name="contact_status" aria-label="Status">
			<option value="" selected={!f.status}>Any status</option>
			{#each data.options.statuses as s (s)}<option value={s} selected={f.status === s}>{s}</option>{/each}
		</select>
		<select name="contact_kind" aria-label="Kind">
			<option value="" selected={!f.kind}>Any kind</option>
			{#each data.options.kinds as k (k)}<option value={k} selected={f.kind === k}>{k}</option>{/each}
		</select>
		<input type="search" name="contact_q" value={f.q} placeholder="Search grants, people, or outcomes" aria-label="Search contacts" />
		<button class="btn js-hide">Filter</button>
	</form>
	{#if filtered}<p class="muted small">{data.rows.length} of {data.total}</p>{/if}
	{#if activeSelected.length > 0}
		<div class="bulk-bar card" role="region" aria-label="Bulk actions">
			<div class="bulk-meta">
				<strong>{activeSelected.length} selected</strong>
				<button type="button" class="link-btn small" onclick={clearSelection}>Clear</button>
			</div>
			<form class="bulk-form" method="post" action="/outreach?/bulkUpdate">
				{#each activeSelected as id (id)}
					<input type="hidden" name="id" value={id} />
				{/each}
				{#if f.q}<input type="hidden" name="contact_q" value={f.q} />{/if}
				{#if f.status}<input type="hidden" name="contact_status" value={f.status} />{/if}
				{#if f.kind}<input type="hidden" name="contact_kind" value={f.kind} />{/if}
				<select name="field" aria-label="Field to update" bind:value={bulkField} onchange={() => (bulkValue = '')}>
					<option value="status">Status</option>
					<option value="priority">Priority</option>
					<option value="kind">Kind</option>
					<option value="owner">Handled by</option>
					<option value="region">Region</option>
				</select>
				<input
					name="value"
					bind:value={bulkValue}
					list="bulk-outreach-values"
					placeholder="New value (blank to clear)"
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
						if (!confirm(`Delete ${n} selected ${n === 1 ? 'contact' : 'contacts'}? This can't be undone.`)) e.preventDefault();
					}}
				>
					Delete
				</button>
			</form>
		</div>
	{/if}
	{#if displayedRows.length}
		<div class="table-wrap">
			<table class="table">
				<thead>
					<tr>
						<th class="select-col">
							<input
								type="checkbox"
								aria-label="Select all contacts"
								checked={allSelected}
								indeterminate={someSelected}
								onchange={(e) => toggleAll(e.currentTarget.checked)}
							/>
						</th>
						<th>Name</th>
						<th>Status</th>
						<th class="wide-only">Outcome</th>
						<th class="wide-only">Kind</th>
						<th class="contact-actions-col"><span class="sr-only">Actions</span></th>
					</tr>
				</thead>
				<tbody>
					{#each displayedRows as r, i (r.id)}
						{@const tone = statusTone(r.status)}
						<tr class:selected={selectedSet.has(r.id)}>
							<td class="select-col">
								<input
									type="checkbox"
									aria-label="Select {r.organization || r.name}"
									checked={selectedSet.has(r.id)}
									onclick={(e) => toggleRow(r.id, i, e.currentTarget.checked, e.shiftKey)}
								/>
							</td>
							<td>
								<a href="/outreach/{r.id}">{r.organization || r.name}</a>
								{#if r.amount}<span class="tag amount-tag">{r.amount}</span>{/if}
								{#if r.organization && (r.people?.length || r.name)}
									<div class="muted small">
										{[r.name, ...(r.people ?? []).map((p) => p.name)]
											.filter((n, idx, arr) => !!n && arr.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === idx)
											.join(', ')}
									</div>
								{/if}
								{#if r.outcome}<div class="mobile-outcome small">{r.outcome}</div>{/if}
							</td>
							<td class="status-cell">
								{#if r.requests?.length}
									<div class="status-pill-group">
										{#each r.requests as req (req.id)}
											<span class="pill status-pill {statusTone(req.status)}" title={req.title}>
												{[req.status || 'Open', req.amount].filter(Boolean).join(' · ')}
											</span>
										{/each}
									</div>
								{:else if splitStatuses(r.status).length}
									<div class="status-pill-group">
										{#each splitStatuses(r.status) as st (st)}
											<span class="pill status-pill {statusTone(st)}">{st}</span>
										{/each}
									</div>
								{:else}
									<span class="muted">—</span>
								{/if}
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
							<td class="wide-only nowrap">{r.kind || '—'}</td>
							<td class="contact-actions-col">
								<form
									method="post"
									action="/outreach/{r.id}?/delete"
									onsubmit={(e) => {
										if (!confirm(`Remove ${r.organization || r.name} from contacts?`)) e.preventDefault();
									}}
								>
									<button class="btn small danger" aria-label="Delete {r.organization || r.name}">Remove</button>
								</form>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{:else}
		<Empty>{filtered ? 'No contacts match.' : 'Nothing here yet.'}</Empty>
	{/if}
	<details class="card disclose">
		<summary>Add a grant or contact</summary>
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
	.outcome-col {
		max-width: 420px;
		white-space: normal;
		line-height: 1.4;
		font-size: 13.5px;
	}
	.mobile-outcome {
		display: none;
		margin-top: 4px;
		color: var(--muted);
		line-height: 1.35;
	}
	.select-col {
		width: 1%;
		padding-right: 0;
		vertical-align: middle;
	}
	tr.selected td {
		background: color-mix(in srgb, var(--accent) 8%, transparent);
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
	.contact-actions-col {
		width: 1%;
		white-space: nowrap;
		text-align: right;
	}
	@media (max-width: 760px) {
		.wide-only {
			display: none;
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
