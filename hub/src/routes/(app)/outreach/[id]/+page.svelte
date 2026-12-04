<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import Backlinks from '$lib/components/Backlinks.svelte';
	import Markdown from '$lib/components/Markdown.svelte';
	import Fields from '$lib/components/OutreachFields.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import PostButton from '$lib/components/PostButton.svelte';
	import { formatTimestamp } from '$lib/dates';
	import type { HubLinkItem } from '../../hub-links/+server';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const r = $derived(data.row);
	const allContactNames = $derived(
		[r.organization ? r.name : '', ...data.people.map((p) => p.name)]
			.filter((n, idx, arr) => !!n && arr.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === idx)
	);
	const sub = $derived([allContactNames.join(', '), r.kind].filter(Boolean).join(' · '));

	let editing = $state(false);
	let saving = $state(false);
	$effect(() => {
		if (page.url.searchParams.get('edit') === '1') editing = true;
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

	const statusPills = $derived(
		(r.status ?? '')
			.split(/[,;]+/)
			.map((s) => s.trim())
			.filter(Boolean)
	);

	function formatSize(bytes: number) {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	function formatEmailDate(ymd: string): string {
		if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
		const d = new Date(`${ymd}T12:00:00Z`);
		return new Intl.DateTimeFormat('en-US', {
			timeZone: 'UTC',
			month: 'short',
			day: 'numeric',
			year: 'numeric'
		}).format(d);
	}

	// Inline email & file link pickers (with multi-select)
	let pickerKind = $state<'email' | 'file' | null>(null);
	let pickerQuery = $state('');
	let pickerItems = $state<HubLinkItem[]>([]);
	let pickerLoading = $state(false);
	let pickerSelected = $state<Record<string, string>>({});
	let pickerLastIdx = $state<number | null>(null);
	let linking = $state(false);
	let pickerTimer: ReturnType<typeof setTimeout> | null = null;
	let uploadInput: HTMLInputElement | null = $state(null);
	let uploading = $state(false);
	let uploadError = $state('');

	// Multiple people at this organization
	let addingPerson = $state(false);
	let editingPersonId = $state<number | null>(null);
	let savingPerson = $state(false);

	// Separate grants / funding requests under this contact
	let addingRequest = $state(false);
	let editingRequestId = $state<number | null>(null);
	let savingRequest = $state(false);

	// Physical / 1:1 outreach meetings
	let addingMeeting = $state(false);
	let editingMeetingId = $state<number | null>(null);
	let savingMeeting = $state(false);

	// External discussions / chats (CampusGroups, Slack, Discord, Teams, etc.)
	let addingDiscussion = $state(false);
	let editingDiscussionId = $state<number | null>(null);
	let savingDiscussion = $state(false);
	const todayIso = $derived(new Date().toLocaleDateString('en-CA', { timeZone: data.zone || 'America/Chicago' }));
	const contactEmails = $derived(
		(r.email ?? '')
			.split(/[,\n;]+/)
			.map((s) => s.trim())
			.filter(Boolean)
	);

	const linkedEmailIds = $derived(new Set(data.linkedEmails.map((e) => String(e.id))));
	const linkedFileKeys = $derived(new Set(data.linkedFiles.map((f) => f.key)));
	const selectedCount = $derived(Object.keys(pickerSelected).length);
	const selectableVisible = $derived(
		pickerItems.filter((item) =>
			pickerKind === 'email' ? !linkedEmailIds.has(item.id) : !linkedFileKeys.has(item.id)
		)
	);
	const allVisibleSelected = $derived(
		selectableVisible.length > 0 && selectableVisible.every((item) => item.id in pickerSelected)
	);

	function isAlreadyLinked(item: HubLinkItem): boolean {
		return pickerKind === 'email' ? linkedEmailIds.has(item.id) : linkedFileKeys.has(item.id);
	}

	async function fetchPicker(kind: 'email' | 'file', q: string) {
		pickerLoading = true;
		try {
			const res = await fetch(`/hub-links?kind=${kind}&q=${encodeURIComponent(q)}`, {
				headers: { accept: 'application/json' }
			});
			if (res.ok) {
				const body = (await res.json()) as { items?: HubLinkItem[] };
				pickerItems = body.items ?? [];
				pickerLastIdx = null;
			}
		} finally {
			pickerLoading = false;
		}
	}

	function openPicker(kind: 'email' | 'file') {
		if (pickerKind === kind) {
			pickerKind = null;
			pickerSelected = {};
			return;
		}
		pickerKind = kind;
		pickerQuery = '';
		pickerSelected = {};
		pickerLastIdx = null;
		void fetchPicker(kind, '');
	}

	$effect(() => {
		if (!pickerKind) return;
		const k = pickerKind;
		const q = pickerQuery.trim();
		if (pickerTimer) clearTimeout(pickerTimer);
		pickerTimer = setTimeout(() => void fetchPicker(k, q), 100);
	});

	function togglePickerItem(item: HubLinkItem, idx: number, shiftKey = false) {
		if (isAlreadyLinked(item)) return;
		const next = { ...pickerSelected };
		const checking = !(item.id in next);
		if (shiftKey && pickerLastIdx !== null) {
			const [start, end] = idx < pickerLastIdx ? [idx, pickerLastIdx] : [pickerLastIdx, idx];
			for (let i = start; i <= end; i++) {
				const rowItem = pickerItems[i];
				if (!rowItem || isAlreadyLinked(rowItem)) continue;
				if (checking) next[rowItem.id] = rowItem.title;
				else delete next[rowItem.id];
			}
		} else if (checking) {
			next[item.id] = item.title;
		} else {
			delete next[item.id];
		}
		pickerSelected = next;
		pickerLastIdx = idx;
	}

	function toggleAllVisible() {
		const next = { ...pickerSelected };
		if (allVisibleSelected) {
			for (const item of selectableVisible) delete next[item.id];
		} else {
			for (const item of selectableVisible) next[item.id] = item.title;
		}
		pickerSelected = next;
	}

	async function linkSelected() {
		if (!pickerKind || !selectedCount || linking) return;
		linking = true;
		try {
			const items = Object.entries(pickerSelected).map(([ref_id, label]) => ({ ref_id, label }));
			const fd = new FormData();
			fd.set('kind', pickerKind);
			fd.set('items', JSON.stringify(items));
			await fetch('?/link', { method: 'POST', body: fd, headers: { accept: 'application/json' } });
			pickerKind = null;
			pickerQuery = '';
			pickerSelected = {};
			await invalidateAll();
		} finally {
			linking = false;
		}
	}

	async function uploadAndLink(files: FileList | null) {
		if (!files?.length || uploading) return;
		uploading = true;
		uploadError = '';
		try {
			const fd = new FormData();
			for (const f of Array.from(files)) fd.append('files', f);
			const res = await fetch('/files/upload', { method: 'POST', body: fd });
			if (!res.ok) {
				uploadError = `Upload failed (${res.status}).`;
				return;
			}
			const body = (await res.json()) as { files?: { key: string; name: string }[] };
			for (const f of body.files ?? []) {
				const lfd = new FormData();
				lfd.set('kind', 'file');
				lfd.set('ref_id', f.key);
				lfd.set('label', f.name);
				await fetch('?/link', { method: 'POST', body: lfd, headers: { accept: 'application/json' } });
			}
			await invalidateAll();
		} catch {
			uploadError = 'Could not upload file.';
		} finally {
			uploading = false;
			if (uploadInput) uploadInput.value = '';
		}
	}

	const detailFacts: { label: string; value: string }[] = [];
</script>

<input
	bind:this={uploadInput}
	type="file"
	multiple
	style="display: none;"
	onchange={(e) => uploadAndLink(e.currentTarget.files)}
/>

<PageHead eyebrow="Grants & Contacts" title={r.organization || r.name} sub={sub || false}>
	{#snippet actions()}
		<a class="btn ghost" href="/outreach">Back</a>
		{#if editing}
			<button type="button" class="btn ghost" onclick={() => (editing = false)}>Cancel</button>
		{:else}
			<button type="button" class="btn primary" onclick={() => (editing = true)}>Edit</button>
		{/if}
		<PostButton action="?/delete" label="Delete" cls="btn danger" confirm="Delete this contact? This can't be undone." />
	{/snippet}
</PageHead>

<div class="outreach-wrap stack">
	{#if editing}
		<form
			method="post"
			action="?/save"
			class="card stack"
			use:enhance={() => {
				saving = true;
				return async ({ result, update }) => {
					saving = false;
					await update();
					if (result.type === 'success' || (result.type === 'redirect' && !result.location.includes('edit=1'))) {
						editing = false;
					}
				};
			}}
		>
			<Fields options={data.options} row={r} />
			<div style="display: flex; gap: 10px;">
				<button class="btn primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
				<button type="button" class="btn ghost" disabled={saving} onclick={() => (editing = false)}>Cancel</button>
			</div>
		</form>
	{:else}
		{#if statusPills.length || r.amount || contactEmails.length || data.href || r.outcome || r.notes || detailFacts.length || !data.requests.length}
			<section class="card stack">
				{#if statusPills.length || r.amount || contactEmails.length || data.href}
					<div class="outreach-badges">
						{#each statusPills as st (st)}
							<span class="pill status-pill {statusTone(st)}">{st}</span>
						{/each}
						{#if r.amount}<span class="tag amount-tag">{r.amount}</span>{/if}
						{#each contactEmails as addr (addr)}
							<a class="outreach-chip-link" href="mailto:{addr}">{addr}</a>
						{/each}
						{#if data.href}<a class="outreach-chip-link" href={data.href} target="_blank" rel="noopener noreferrer">{data.href} ↗</a>{/if}
					</div>
				{/if}

				{#if r.outcome}
					<div>
						<h3 class="outreach-label">Outcome</h3>
						<div class="outreach-prose"><Markdown text={r.outcome} /></div>
					</div>
				{/if}

				{#if r.notes}
					<div>
						<h3 class="outreach-label">Notes</h3>
						<div class="outreach-prose"><Markdown text={r.notes} /></div>
					</div>
				{:else if !r.outcome && !data.requests.length}
					<p class="muted small" style="margin: 0;">No outcome or notes yet. Click <strong>Edit</strong> to add details.</p>
				{/if}

				{#if detailFacts.length}
					<dl class="outreach-facts">
						{#each detailFacts as f (f.label)}
							<div>
								<dt>{f.label}</dt>
								<dd>{f.value}</dd>
							</div>
						{/each}
					</dl>
				{/if}
			</section>
		{/if}
	{/if}

	<section class="card stack">
		<header class="outreach-sec-head">
			<h2 class="section-title" style="margin: 0;">People <span class="count">{data.people.length + (r.organization && r.name && !data.people.some((p) => p.name.toLowerCase() === r.name.toLowerCase()) ? 1 : 0)}</span></h2>
			<button
				type="button"
				class="btn small"
				onclick={() => {
					addingPerson = !addingPerson;
					if (addingPerson) editingPersonId = null;
				}}
			>
				{addingPerson ? 'Close' : '+ Add person'}
			</button>
		</header>

		{#if addingPerson}
			<form
				method="post"
				action="?/savePerson"
				class="outreach-picker stack"
				use:enhance={() => {
					savingPerson = true;
					return async ({ update }) => {
						savingPerson = false;
						addingPerson = false;
						await update();
					};
				}}
			>
				<div class="field-pair">
					<label class="outreach-mini-field">
						<span>Name</span>
						<input type="text" name="name" maxlength={200} placeholder="e.g. Lewis Sheats" required />
					</label>
					<label class="outreach-mini-field">
						<span>Role / title (optional)</span>
						<input type="text" name="role" maxlength={160} placeholder="e.g. Director, Advisor, Program Manager" />
					</label>
				</div>
				<label class="outreach-mini-field">
					<span>Email (optional)</span>
					<input type="email" name="email" maxlength={200} placeholder="e.g. name@wisc.edu" />
				</label>
				<label class="outreach-mini-field">
					<span>Notes (optional)</span>
					<textarea name="notes" rows={2} maxlength={2000} placeholder="How we know them, what they handle…"></textarea>
				</label>
				<div style="display: flex; gap: 8px;">
					<button class="btn small primary" disabled={savingPerson}>{savingPerson ? 'Saving…' : 'Save person'}</button>
					<button type="button" class="btn small ghost" onclick={() => (addingPerson = false)}>Cancel</button>
				</div>
			</form>
		{/if}

		{#if data.people.length || (r.organization && r.name)}
			<ul class="outreach-meeting-list">
				{#if r.organization && r.name && !data.people.some((p) => p.name.toLowerCase() === r.name.toLowerCase())}
					<li class="outreach-meeting-item stack">
						<div class="outreach-meeting-head">
							<div class="outreach-meeting-meta">
								<strong>{r.name}</strong>
								{#each contactEmails as addr (addr)}
									<a class="outreach-chip-link" href="mailto:{addr}">{addr}</a>
								{/each}
							</div>
							<button type="button" class="link-btn small muted" onclick={() => (editing = true)}>Edit</button>
						</div>
					</li>
				{/if}
				{#each data.people as person (person.id)}
					<li class="outreach-meeting-item stack">
						{#if editingPersonId === person.id}
							<form
								method="post"
								action="?/savePerson"
								class="stack"
								use:enhance={() => {
									savingPerson = true;
									return async ({ update }) => {
										savingPerson = false;
										editingPersonId = null;
										await update();
									};
								}}
							>
								<input type="hidden" name="person_id" value={person.id} />
								<div class="field-pair">
									<label class="outreach-mini-field">
										<span>Name</span>
										<input type="text" name="name" maxlength={200} value={person.name} required />
									</label>
									<label class="outreach-mini-field">
										<span>Role / title</span>
										<input type="text" name="role" maxlength={160} value={person.role} />
									</label>
								</div>
								<label class="outreach-mini-field">
									<span>Email</span>
									<input type="email" name="email" maxlength={200} value={person.email} />
								</label>
								<label class="outreach-mini-field">
									<span>Notes</span>
									<textarea name="notes" rows={2} maxlength={2000} value={person.notes}></textarea>
								</label>
								<div style="display: flex; gap: 8px;">
									<button class="btn small primary" disabled={savingPerson}>{savingPerson ? 'Saving…' : 'Save'}</button>
									<button type="button" class="btn small ghost" onclick={() => (editingPersonId = null)}>Cancel</button>
								</div>
							</form>
						{:else}
							<div class="outreach-meeting-head">
								<div class="outreach-meeting-meta">
									<strong>{person.name || person.email}</strong>
									{#if person.role}<span class="tag">{person.role}</span>{/if}
									{#if person.email}<a class="outreach-chip-link" href="mailto:{person.email}">{person.email}</a>{/if}
								</div>
								<div class="outreach-meeting-actions">
									<button
										type="button"
										class="link-btn small muted"
										onclick={() => {
											editingPersonId = person.id;
											addingPerson = false;
										}}
									>
										Edit
									</button>
									<form method="post" action="?/deletePerson" use:enhance>
										<input type="hidden" name="person_id" value={person.id} />
										<button class="link-btn small muted" title="Remove person">Delete</button>
									</form>
								</div>
							</div>
							{#if person.notes}
								<div class="outreach-prose"><Markdown text={person.notes} /></div>
							{/if}
						{/if}
					</li>
				{/each}
			</ul>
		{:else if !addingPerson}
			<p class="muted small" style="margin: 0;">No people listed yet.</p>
		{/if}
	</section>

	<section class="card stack">
		<header class="outreach-sec-head">
			<h2 class="section-title" style="margin: 0;">Grants &amp; requests <span class="count">{data.requests.length}</span></h2>
			<button
				type="button"
				class="btn small"
				onclick={() => {
					addingRequest = !addingRequest;
					if (addingRequest) editingRequestId = null;
				}}
			>
				{addingRequest ? 'Close' : '+ Add request'}
			</button>
		</header>

		{#if addingRequest}
			<form
				method="post"
				action="?/saveRequest"
				class="outreach-picker stack"
				use:enhance={() => {
					savingRequest = true;
					return async ({ update }) => {
						savingRequest = false;
						addingRequest = false;
						await update();
					};
				}}
			>
				<label class="outreach-mini-field">
					<span>Grant / request name</span>
					<input type="text" name="title" maxlength={200} placeholder="e.g. CS-RSO Small Fund, Large Events Fund" required />
				</label>
				<div class="field-pair">
					<label class="outreach-mini-field">
						<span>Status</span>
						<input type="text" name="status" list="req-statuses" maxlength={80} placeholder="e.g. Approved, Denied, Applied" />
					</label>
					<label class="outreach-mini-field">
						<span>Amount / value</span>
						<input type="text" name="amount" maxlength={120} placeholder="e.g. $500, $3,000" />
					</label>
				</div>
				<label class="outreach-mini-field">
					<span>Notes (optional)</span>
					<textarea name="notes" rows={2} maxlength={2000} placeholder="Reason, restrictions, deadline, or next steps…"></textarea>
				</label>
				<div style="display: flex; gap: 8px;">
					<button class="btn small primary" disabled={savingRequest}>{savingRequest ? 'Saving…' : 'Save request'}</button>
					<button type="button" class="btn small ghost" onclick={() => (addingRequest = false)}>Cancel</button>
				</div>
			</form>
		{/if}

		{#if data.requests.length}
			<ul class="outreach-meeting-list">
				{#each data.requests as req (req.id)}
					<li class="outreach-meeting-item stack">
						{#if editingRequestId === req.id}
							<form
								method="post"
								action="?/saveRequest"
								class="stack"
								use:enhance={() => {
									savingRequest = true;
									return async ({ update }) => {
										savingRequest = false;
										editingRequestId = null;
										await update();
									};
								}}
							>
								<input type="hidden" name="request_id" value={req.id} />
								<label class="outreach-mini-field">
									<span>Grant / request name</span>
									<input type="text" name="title" maxlength={200} value={req.title} required />
								</label>
								<div class="field-pair">
									<label class="outreach-mini-field">
										<span>Status</span>
										<input type="text" name="status" list="req-statuses" maxlength={80} value={req.status} />
									</label>
									<label class="outreach-mini-field">
										<span>Amount / value</span>
										<input type="text" name="amount" maxlength={120} value={req.amount} />
									</label>
								</div>
								<label class="outreach-mini-field">
									<span>Notes (optional)</span>
									<textarea name="notes" rows={2} maxlength={2000} value={req.notes}></textarea>
								</label>
								<div style="display: flex; gap: 8px;">
									<button class="btn small primary" disabled={savingRequest}>{savingRequest ? 'Saving…' : 'Save'}</button>
									<button type="button" class="btn small ghost" onclick={() => (editingRequestId = null)}>Cancel</button>
								</div>
							</form>
						{:else}
							<div class="outreach-meeting-head">
								<div class="outreach-meeting-meta">
									<strong>{req.title || 'Funding request'}</strong>
									{#if req.status}<span class="pill status-pill {statusTone(req.status)}">{req.status}</span>{/if}
									{#if req.amount}<span class="tag amount-tag">{req.amount}</span>{/if}
								</div>
								<div class="outreach-meeting-actions">
									<button
										type="button"
										class="link-btn small muted"
										onclick={() => {
											editingRequestId = req.id;
											addingRequest = false;
										}}
									>
										Edit
									</button>
									<form method="post" action="?/deleteRequest" use:enhance>
										<input type="hidden" name="request_id" value={req.id} />
										<button class="link-btn small muted" title="Delete request">Delete</button>
									</form>
								</div>
							</div>
							{#if req.notes}
								<div class="outreach-prose"><Markdown text={req.notes} /></div>
							{/if}
						{/if}
					</li>
				{/each}
			</ul>
		{:else if !addingRequest}
			<p class="muted small" style="margin: 0;">Track separate grants or funding asks under this contact (e.g. one approved, another denied).</p>
		{/if}
		<datalist id="req-statuses">
			{#each ['Approved', 'Denied', 'Applied', 'In progress', 'Waiting', 'Confirmed', 'Redirected'] as s (s)}
				<option value={s}></option>
			{/each}
		</datalist>
	</section>

	<section class="card stack">
		<header class="outreach-sec-head">
			<h2 class="section-title" style="margin: 0;">Meetings <span class="count">{data.meetings.length}</span></h2>
			<button
				type="button"
				class="btn small"
				onclick={() => {
					addingMeeting = !addingMeeting;
					if (addingMeeting) editingMeetingId = null;
				}}
			>
				{addingMeeting ? 'Close' : '+ Log meeting'}
			</button>
		</header>

		{#if addingMeeting}
			<form
				method="post"
				action="?/saveMeeting"
				class="outreach-picker stack"
				use:enhance={() => {
					savingMeeting = true;
					return async ({ update }) => {
						savingMeeting = false;
						addingMeeting = false;
						await update();
					};
				}}
			>
				<div class="field-pair">
					<label class="outreach-mini-field">
						<span>Date</span>
						<input type="date" name="meeting_date" value={todayIso} required />
					</label>
					<label class="outreach-mini-field">
						<span>Location</span>
						<input type="text" name="location" maxlength={200} placeholder="e.g. Morgridge Hall, In-person, Zoom" />
					</label>
				</div>
				<label class="outreach-mini-field">
					<span>Attendees</span>
					<input type="text" name="attendees" maxlength={400} placeholder="e.g. Evan, Joslyn, Paul Barford" />
				</label>
				<label class="outreach-mini-field">
					<span>Notes &amp; takeaways</span>
					<textarea name="summary" rows={3} maxlength={5000} placeholder="What was discussed, decisions, follow-ups…"></textarea>
				</label>
				<div style="display: flex; gap: 8px;">
					<button class="btn small primary" disabled={savingMeeting}>{savingMeeting ? 'Saving…' : 'Save meeting'}</button>
					<button type="button" class="btn small ghost" onclick={() => (addingMeeting = false)}>Cancel</button>
				</div>
			</form>
		{/if}

		{#if data.meetings.length}
			<ul class="outreach-meeting-list">
				{#each data.meetings as m (m.id)}
					<li class="outreach-meeting-item stack">
						{#if editingMeetingId === m.id}
							<form
								method="post"
								action="?/saveMeeting"
								class="stack"
								use:enhance={() => {
									savingMeeting = true;
									return async ({ update }) => {
										savingMeeting = false;
										editingMeetingId = null;
										await update();
									};
								}}
							>
								<input type="hidden" name="meeting_id" value={m.id} />
								<div class="field-pair">
									<label class="outreach-mini-field">
										<span>Date</span>
										<input type="date" name="meeting_date" value={m.meeting_date} required />
									</label>
									<label class="outreach-mini-field">
										<span>Location</span>
										<input type="text" name="location" maxlength={200} value={m.location} placeholder="e.g. Morgridge Hall, In-person, Zoom" />
									</label>
								</div>
								<label class="outreach-mini-field">
									<span>Attendees</span>
									<input type="text" name="attendees" maxlength={400} value={m.attendees} placeholder="Who attended" />
								</label>
								<label class="outreach-mini-field">
									<span>Notes &amp; takeaways</span>
									<textarea name="summary" rows={3} maxlength={5000} value={m.summary}></textarea>
								</label>
								<div style="display: flex; gap: 8px;">
									<button class="btn small primary" disabled={savingMeeting}>{savingMeeting ? 'Saving…' : 'Save'}</button>
									<button type="button" class="btn small ghost" onclick={() => (editingMeetingId = null)}>Cancel</button>
								</div>
							</form>
						{:else}
							<div class="outreach-meeting-head">
								<div class="outreach-meeting-meta">
									{#if m.meeting_date}<strong>{formatEmailDate(m.meeting_date) || m.meeting_date}</strong>{/if}
									{#if m.location}<span class="tag">{m.location}</span>{/if}
									{#if m.attendees}<span class="muted small">{m.attendees}</span>{/if}
								</div>
								<div class="outreach-meeting-actions">
									<button
										type="button"
										class="link-btn small muted"
										onclick={() => {
											editingMeetingId = m.id;
											addingMeeting = false;
										}}
									>
										Edit
									</button>
									<form method="post" action="?/deleteMeeting" use:enhance>
										<input type="hidden" name="meeting_id" value={m.id} />
										<button class="link-btn small muted" title="Delete meeting">Delete</button>
									</form>
								</div>
							</div>
							{#if m.summary}
								<div class="outreach-prose"><Markdown text={m.summary} /></div>
							{/if}
						{/if}
					</li>
				{/each}
			</ul>
		{:else if !addingMeeting}
			<p class="muted small" style="margin: 0;">No physical or 1:1 meetings logged yet.</p>
		{/if}
	</section>

	<section class="card stack">
		<header class="outreach-sec-head">
			<h2 class="section-title" style="margin: 0;">Linked emails <span class="count">{data.linkedEmails.length}</span></h2>
			<button type="button" class="btn small" onclick={() => openPicker('email')}>
				{pickerKind === 'email' ? 'Close' : '+ Link email'}
			</button>
		</header>

		{#if pickerKind === 'email'}
			<div class="outreach-picker stack">
				<input
					type="search"
					bind:value={pickerQuery}
					placeholder="Search emails by person, subject, or body…"
					aria-label="Search emails to link"
				/>
				{#if pickerLoading}
					<p class="muted small" style="margin: 0;">Searching emails…</p>
				{:else if pickerItems.length === 0}
					<p class="muted small" style="margin: 0;">No matching emails.</p>
				{:else}
					<div class="outreach-picker-bar">
						<button type="button" class="link-btn small" onclick={toggleAllVisible} disabled={selectableVisible.length === 0}>
							{allVisibleSelected ? 'Deselect visible' : `Select all (${selectableVisible.length})`}
						</button>
						<div style="display: flex; align-items: center; gap: 8px;">
							{#if selectedCount > 0}
								<button type="button" class="link-btn small muted" onclick={() => (pickerSelected = {})}>Clear</button>
							{/if}
							<button type="button" class="btn small primary" disabled={!selectedCount || linking} onclick={linkSelected}>
								{linking ? 'Linking…' : selectedCount ? `Link selected (${selectedCount})` : 'Select emails'}
							</button>
						</div>
					</div>
					<ul class="outreach-picker-list">
						{#each pickerItems as item, idx (item.id)}
							{@const linked = isAlreadyLinked(item)}
							{@const checked = item.id in pickerSelected}
							<li>
								<button
									type="button"
									class="outreach-picker-item"
									class:selected={checked}
									class:linked
									disabled={linked}
									onclick={(e) => togglePickerItem(item, idx, e.shiftKey)}
								>
									<input type="checkbox" {checked} disabled={linked} tabindex={-1} aria-hidden="true" />
									<span class="outreach-picker-text">
										<strong>{item.title}</strong>
										<span class="muted small">{item.subtitle}</span>
									</span>
									{#if linked}<span class="tag small">Linked</span>{/if}
								</button>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}

		{#if data.linkedEmails.length}
			<ul class="outreach-link-list">
				{#each data.linkedEmails as email (email.id)}
					<li>
						<a href="/email/{email.id}" target="_blank" rel="noopener noreferrer" class="outreach-link-main">
							<strong>{email.subject || '(no subject)'}</strong>
							<span class="muted small">
								{[email.sender, email.first_on ? `Started ${formatEmailDate(email.first_on)}` : email.last_at ? formatTimestamp(email.last_at, data.zone) : ''].filter(Boolean).join(' · ')}
							</span>
						</a>
						{#if email.link_id}
							<form method="post" action="?/unlink" use:enhance>
								<input type="hidden" name="link_id" value={email.link_id} />
								<button class="link-btn small muted" title="Unlink email">Remove</button>
							</form>
						{/if}
					</li>
				{/each}
			</ul>
		{:else if pickerKind !== 'email'}
			<p class="muted small" style="margin: 0;">No linked emails yet.</p>
		{/if}
	</section>

	<section class="card stack">
		<header class="outreach-sec-head">
			<h2 class="section-title" style="margin: 0;">Discussions &amp; chats <span class="count">{data.discussions.length}</span></h2>
			<button
				type="button"
				class="btn small"
				onclick={() => {
					addingDiscussion = !addingDiscussion;
					if (addingDiscussion) editingDiscussionId = null;
				}}
			>
				{addingDiscussion ? 'Close' : '+ Add discussion'}
			</button>
		</header>

		{#if addingDiscussion}
			<form
				method="post"
				action="?/saveDiscussion"
				class="outreach-picker stack"
				use:enhance={() => {
					savingDiscussion = true;
					return async ({ update }) => {
						savingDiscussion = false;
						addingDiscussion = false;
						await update();
					};
				}}
			>
				<div class="field-pair">
					<label class="outreach-mini-field">
						<span>Platform</span>
						<input type="text" name="platform" maxlength={80} placeholder="e.g. CampusGroups, Slack, Discord" />
					</label>
					<label class="outreach-mini-field">
						<span>Started date</span>
						<input type="date" name="started_on" value={todayIso} />
					</label>
				</div>
				<label class="outreach-mini-field">
					<span>Title</span>
					<input type="text" name="title" maxlength={300} placeholder="Discussion subject or title" required />
				</label>
				<div class="field-pair">
					<label class="outreach-mini-field">
						<span>Participants (optional)</span>
						<input type="text" name="participants" maxlength={400} placeholder="e.g. Evan Liu, Kayla Lentz" />
					</label>
					<label class="outreach-mini-field">
						<span>Link (optional)</span>
						<input type="url" name="url" maxlength={600} placeholder="https://…" />
					</label>
				</div>
				<label class="outreach-mini-field">
					<span>Transcript / summary</span>
					<textarea name="transcript" rows={5} maxlength={30000} placeholder="Paste or summarize the messages (Markdown supported)…"></textarea>
				</label>
				<div style="display: flex; gap: 8px;">
					<button class="btn small primary" disabled={savingDiscussion}>{savingDiscussion ? 'Saving…' : 'Save discussion'}</button>
					<button type="button" class="btn small ghost" onclick={() => (addingDiscussion = false)}>Cancel</button>
				</div>
			</form>
		{/if}

		{#if data.discussions.length}
			<ul class="outreach-meeting-list">
				{#each data.discussions as d (d.id)}
					<li class="outreach-meeting-item stack">
						{#if editingDiscussionId === d.id}
							<form
								method="post"
								action="?/saveDiscussion"
								class="stack"
								use:enhance={() => {
									savingDiscussion = true;
									return async ({ update }) => {
										savingDiscussion = false;
										editingDiscussionId = null;
										await update();
									};
								}}
							>
								<input type="hidden" name="discussion_id" value={d.id} />
								<div class="field-pair">
									<label class="outreach-mini-field">
										<span>Platform</span>
										<input type="text" name="platform" maxlength={80} value={d.platform} />
									</label>
									<label class="outreach-mini-field">
										<span>Started date</span>
										<input type="date" name="started_on" value={d.started_on} />
									</label>
								</div>
								<label class="outreach-mini-field">
									<span>Title</span>
									<input type="text" name="title" maxlength={300} value={d.title} required />
								</label>
								<div class="field-pair">
									<label class="outreach-mini-field">
										<span>Participants</span>
										<input type="text" name="participants" maxlength={400} value={d.participants} />
									</label>
									<label class="outreach-mini-field">
										<span>Link</span>
										<input type="url" name="url" maxlength={600} value={d.url} />
									</label>
								</div>
								<label class="outreach-mini-field">
									<span>Transcript / summary</span>
									<textarea name="transcript" rows={6} maxlength={30000} value={d.transcript}></textarea>
								</label>
								<div style="display: flex; gap: 8px;">
									<button class="btn small primary" disabled={savingDiscussion}>{savingDiscussion ? 'Saving…' : 'Save'}</button>
									<button type="button" class="btn small ghost" onclick={() => (editingDiscussionId = null)}>Cancel</button>
								</div>
							</form>
						{:else}
							<div class="outreach-meeting-head">
								<div class="outreach-meeting-meta">
									{#if d.platform}<span class="tag">{d.platform}</span>{/if}
									{#if d.url}
										<a href={d.url} target="_blank" rel="noopener noreferrer"><strong>{d.title || 'Discussion'} ↗</strong></a>
									{:else}
										<strong>{d.title || 'Discussion'}</strong>
									{/if}
								</div>
								<div class="outreach-meeting-actions">
									<button
										type="button"
										class="link-btn small muted"
										onclick={() => {
											editingDiscussionId = d.id;
											addingDiscussion = false;
										}}
									>
										Edit
									</button>
									<form method="post" action="?/deleteDiscussion" use:enhance>
										<input type="hidden" name="discussion_id" value={d.id} />
										<button class="link-btn small muted" title="Delete discussion">Delete</button>
									</form>
								</div>
							</div>
							{#if d.participants || d.started_on}
								<p class="muted small" style="margin: 0;">
									{[d.participants, d.started_on ? `Started ${formatEmailDate(d.started_on) || d.started_on}` : ''].filter(Boolean).join(' · ')}
								</p>
							{/if}
							{#if d.transcript}
								<details class="outreach-transcript" open>
									<summary class="muted small">Transcript</summary>
									<div class="outreach-prose" style="margin-top: 8px;"><Markdown text={d.transcript} /></div>
								</details>
							{/if}
						{/if}
					</li>
				{/each}
			</ul>
		{:else if !addingDiscussion}
			<p class="muted small" style="margin: 0;">No CampusGroups, Slack, or other chat threads archived yet.</p>
		{/if}
	</section>

	<section class="card stack">
		<header class="outreach-sec-head">
			<h2 class="section-title" style="margin: 0;">Files <span class="count">{data.linkedFiles.length}</span></h2>
			<div style="display: flex; gap: 6px; flex-wrap: wrap;">
				<button type="button" class="btn small primary" disabled={uploading} onclick={() => uploadInput?.click()}>
					{uploading ? 'Uploading…' : '+ Upload file'}
				</button>
				<button type="button" class="btn small" onclick={() => openPicker('file')}>
					{pickerKind === 'file' ? 'Close' : '+ Link existing'}
				</button>
			</div>
		</header>

		{#if uploadError}<p class="bad small" style="margin: 0;">{uploadError}</p>{/if}

		{#if pickerKind === 'file'}
			<div class="outreach-picker stack">
				<input
					type="search"
					bind:value={pickerQuery}
					placeholder="Search existing club & team files…"
					aria-label="Search files to link"
				/>
				{#if pickerLoading}
					<p class="muted small" style="margin: 0;">Searching files…</p>
				{:else if pickerItems.length === 0}
					<p class="muted small" style="margin: 0;">No matching files.</p>
				{:else}
					<div class="outreach-picker-bar">
						<button type="button" class="link-btn small" onclick={toggleAllVisible} disabled={selectableVisible.length === 0}>
							{allVisibleSelected ? 'Deselect visible' : `Select all (${selectableVisible.length})`}
						</button>
						<div style="display: flex; align-items: center; gap: 8px;">
							{#if selectedCount > 0}
								<button type="button" class="link-btn small muted" onclick={() => (pickerSelected = {})}>Clear</button>
							{/if}
							<button type="button" class="btn small primary" disabled={!selectedCount || linking} onclick={linkSelected}>
								{linking ? 'Linking…' : selectedCount ? `Link selected (${selectedCount})` : 'Select files'}
							</button>
						</div>
					</div>
					<ul class="outreach-picker-list">
						{#each pickerItems as item, idx (item.id)}
							{@const linked = isAlreadyLinked(item)}
							{@const checked = item.id in pickerSelected}
							<li>
								<button
									type="button"
									class="outreach-picker-item"
									class:selected={checked}
									class:linked
									disabled={linked}
									onclick={(e) => togglePickerItem(item, idx, e.shiftKey)}
								>
									<input type="checkbox" {checked} disabled={linked} tabindex={-1} aria-hidden="true" />
									<span class="outreach-picker-text">
										<strong>{item.title}</strong>
										<span class="muted small">{item.subtitle}</span>
									</span>
									{#if linked}<span class="tag small">Linked</span>{/if}
								</button>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}

		{#if data.linkedFiles.length}
			<ul class="outreach-link-list">
				{#each data.linkedFiles as f (f.key)}
					<li>
						<a href="/files/{encodeURIComponent(f.key)}" target="_blank" rel="noopener noreferrer" class="outreach-link-main">
							<strong>{f.name}</strong>
							<span class="muted small">{formatSize(f.size)}</span>
						</a>
						{#if f.link_id}
							<form method="post" action="?/unlink" use:enhance>
								<input type="hidden" name="link_id" value={f.link_id} />
								<button class="link-btn small muted" title="Unlink file">Remove</button>
							</form>
						{/if}
					</li>
				{/each}
			</ul>
		{:else if pickerKind !== 'file'}
			<p class="muted small" style="margin: 0;">No files attached yet.</p>
		{/if}
	</section>

	<Backlinks items={data.backlinks} />
</div>

<style>
	.outreach-wrap {
		max-width: 780px;
	}
	.outreach-badges {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}
	.outreach-chip-link {
		font-size: 0.88rem;
		word-break: break-word;
	}
	.outreach-label {
		margin: 0 0 6px;
		font-size: 0.78rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--muted);
	}
	.outreach-prose :global(p:first-child) {
		margin-top: 0;
	}
	.outreach-prose :global(p:last-child) {
		margin-bottom: 0;
	}
	.outreach-facts {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
		gap: 10px 18px;
		margin: 4px 0 0;
		padding-top: 12px;
		border-top: 1px solid var(--line);
	}
	.outreach-facts dt {
		font-size: 0.75rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--muted);
	}
	.outreach-facts dd {
		margin: 2px 0 0;
		font-size: 0.92rem;
	}
	.outreach-sec-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
	}
	.outreach-link-list,
	.outreach-picker-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}
	.outreach-link-list li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 10px;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 45%, var(--bg));
	}
	.outreach-link-main {
		display: flex;
		flex-direction: column;
		gap: 2px;
		text-decoration: none;
		min-width: 0;
		flex: 1;
	}
	.outreach-link-main strong {
		color: var(--fg);
		font-size: 0.94rem;
		overflow-wrap: anywhere;
	}
	.outreach-link-main:hover strong {
		text-decoration: underline;
	}
	.outreach-picker {
		padding: 10px;
		border-radius: 10px;
		border: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 55%, var(--bg));
	}
	.outreach-picker-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 2px 2px 4px;
		border-bottom: 1px solid var(--line);
	}
	.outreach-picker-item {
		width: 100%;
		display: flex;
		align-items: center;
		gap: 10px;
		text-align: left;
		padding: 7px 10px;
		border-radius: 8px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--fg);
		cursor: pointer;
	}
	.outreach-picker-item input[type='checkbox'] {
		width: auto;
		margin: 0;
		flex: none;
		pointer-events: none;
		accent-color: var(--accent, #c5050c);
	}
	.outreach-picker-text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		flex: 1;
	}
	.outreach-picker-text strong {
		overflow-wrap: anywhere;
	}
	.outreach-picker-item:hover:not(:disabled) {
		background: rgba(255, 255, 255, 0.06);
		border-color: var(--line);
	}
	.outreach-picker-item.selected {
		background: rgba(197, 5, 12, 0.14);
		border-color: rgba(197, 5, 12, 0.45);
	}
	.outreach-picker-item.linked {
		opacity: 0.55;
		cursor: default;
	}
	.outreach-mini-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 0.85rem;
		color: var(--muted);
	}
	.outreach-meeting-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 10px;
	}
	.outreach-meeting-item {
		padding: 10px 12px;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 45%, var(--bg));
	}
	.outreach-meeting-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
	}
	.outreach-meeting-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 10px;
	}
	.outreach-meeting-actions {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.outreach-transcript summary {
		cursor: pointer;
		user-select: none;
	}
	.status-pill {
		font-weight: 600;
	}
	.status-pill.good {
		background: rgba(34, 197, 94, 0.16);
		color: #86efac;
	}
	.status-pill.bad {
		background: rgba(239, 68, 68, 0.16);
		color: #fca5a5;
	}
	.status-pill.blue {
		background: rgba(59, 130, 246, 0.16);
		color: #93c5fd;
	}
	.status-pill.warn {
		background: rgba(245, 158, 11, 0.16);
		color: #fcd34d;
	}
</style>
