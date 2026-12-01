<script lang="ts">
	import { submitOnSelect } from '$lib/actions.js';
	import type { BulkField, ContactsSection } from '$lib/server/outreach';
	import Empty from './Empty.svelte';
	import OutreachFields from './OutreachFields.svelte';

	/** Companies, faculty, campus offices and others outside the club, on the Business team's page. */
	let { data, root }: { data: ContactsSection; root: string } = $props();
	const f = $derived(data.filter);
	const filtered = $derived(!!(f.q || f.status || f.kind));

	let selected = $state<number[]>([]);
	let lastIndex = $state<number | null>(null);
	let bulkField = $state<BulkField>('status');
	let bulkValue = $state('');

	const visibleIds = $derived(data.rows.map((r) => r.id));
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
	<h2 class="section-title">Contacts <span class="count">{data.total}</span></h2>
	<p class="muted small">Only execs and the Business team see these, and none of them are on the newsletter list.</p>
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
		<input type="search" name="contact_q" value={f.q} placeholder="Search contacts" aria-label="Search contacts" />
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
	{#if data.rows.length}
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
						<th>Organization</th>
						<th class="wide-only">Kind</th>
						<th>Status</th>
						<th class="wide-only">Priority</th>
						<th class="wide-only">Handled by</th>
						<th class="contact-actions-col"><span class="sr-only">Actions</span></th>
					</tr>
				</thead>
				<tbody>
					{#each data.rows as r, i (r.id)}
						<tr class:selected={selectedSet.has(r.id)}>
							<td class="select-col">
								<input
									type="checkbox"
									aria-label="Select {r.organization || r.name}"
									checked={selectedSet.has(r.id)}
									onclick={(e) => toggleRow(r.id, i, e.currentTarget.checked, e.shiftKey)}
								/>
							</td>
							<td class="clip">
								<a href="/outreach/{r.id}">{r.organization || r.name}</a>
								{#if r.organization && r.name}<div class="muted small">{r.name}</div>{/if}
								{#if r.email}<div class="muted small">{r.email}</div>{/if}
							</td>
							<td class="wide-only">{r.kind}</td>
							<td>{r.status}</td>
							<td class="wide-only">{r.priority}</td>
							<td class="wide-only">{r.owner}</td>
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
		<Empty>{filtered ? 'No contacts match.' : 'No contacts yet.'}</Empty>
	{/if}
	<details class="card disclose">
		<summary>Add a contact</summary>
		<form method="post" action="/outreach?/add" class="stack">
			<OutreachFields options={data.options} />
			<div><button class="btn primary">Add</button></div>
		</form>
	</details>
</section>

<style>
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
	.contact-actions-col {
		width: 1%;
		white-space: nowrap;
		text-align: right;
	}
	/* On a phone, the name and status fit; the rest is on each contact's page. */
	@media (max-width: 640px) {
		.wide-only {
			display: none;
		}
		.bulk-form {
			justify-content: flex-start;
		}
		.bulk-form input {
			max-width: none;
		}
	}
</style>
