<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import { disableScrollHandling, goto, invalidateAll, onNavigate } from '$app/navigation';
	import Empty from '$lib/components/Empty.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import Tabs from '$lib/components/Tabs.svelte';
	import { avatarHue, dayGroup, listDate } from '$lib/inbox';
	import { initials } from '$lib/ui';
	import type { LayoutData } from './$types';

	// Laid out like Outlook: the message list on the left, the picked conversation in a reading pane on
	// the right. On a narrow screen one shows at a time.
	let { data, children }: { data: LayoutData; children: Snippet } = $props();
	const current = $derived(page.params.id ? Number(page.params.id) : null);
	const isSentLog = $derived(page.route.id?.startsWith('/(app)/email/sent') ?? false);
	const composing = $derived(page.route.id === '/(app)/email/new');
	let listPane: HTMLElement;
	let mobileList: { folder: string; y: number } | undefined;

	// Search & bulk select state
	let searchText = $state('');
	let selectMode = $state(false);
	let selected = $state<number[]>([]);
	let lastIdx = $state<number | null>(null);
	let bulkBusy = $state(false);

	$effect(() => {
		searchText = data.q ?? '';
	});

	const visibleThreadIds = $derived(data.threads.map((t) => t.id));
	const selectedSet = $derived(new Set(selected));
	const activeSelected = $derived(visibleThreadIds.filter((id) => selectedSet.has(id)));
	const allSelected = $derived(visibleThreadIds.length > 0 && activeSelected.length === visibleThreadIds.length);

	function submitSearch(e: SubmitEvent) {
		e.preventDefault();
		const params = new URLSearchParams();
		if (data.show !== 'open') params.set('show', data.show);
		if (data.show === 'sent' && data.showAuto) params.set('auto', '1');
		if (searchText.trim()) params.set('q', searchText.trim());
		goto(`/email${params.size ? `?${params}` : ''}`, { keepFocus: true });
	}

	function clearSearch() {
		searchText = '';
		const params = new URLSearchParams();
		if (data.show !== 'open') params.set('show', data.show);
		if (data.show === 'sent' && data.showAuto) params.set('auto', '1');
		goto(`/email${params.size ? `?${params}` : ''}`, { keepFocus: true });
	}

	function toggleAutoSent() {
		const params = new URLSearchParams();
		params.set('show', 'sent');
		if (!data.showAuto) params.set('auto', '1');
		if (data.q) params.set('q', data.q);
		goto(`/email?${params}`, { keepFocus: true });
	}

	const sentHref = (r: { id: number; thread_id: number | null }) => {
		const params = new URLSearchParams();
		if (r.thread_id) {
			params.set('show', 'sent');
			params.set('sent', String(r.id));
			if (data.showAuto) params.set('auto', '1');
			if (data.q) params.set('q', data.q);
			return `/email/${r.thread_id}?${params}`;
		}
		if (data.showAuto) params.set('auto', '1');
		if (data.q) params.set('q', data.q);
		return `/email/sent/${r.id}${params.size ? `?${params}` : ''}`;
	};

	const activeSentId = $derived.by(() => {
		if (data.show !== 'sent') return null;
		if (isSentLog) return current;
		const s = page.url.searchParams.get('sent');
		if (s && /^[0-9]+$/.test(s)) return Number(s);
		return data.sent.find((r) => r.thread_id === current)?.id ?? null;
	});

	function handleThreadRowClick(e: MouseEvent, id: number) {
		if (!selectMode && activeSelected.length === 0) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest('input[type="checkbox"]')) return;
		e.preventDefault();
		toggleThread(id, !selectedSet.has(id), e.shiftKey);
	}

	function toggleThread(id: number, checked: boolean, shiftKey: boolean) {
		const idx = visibleThreadIds.indexOf(id);
		const next = new Set(activeSelected);
		if (shiftKey && lastIdx !== null && idx >= 0) {
			const [from, to] = [Math.min(lastIdx, idx), Math.max(lastIdx, idx)];
			for (let i = from; i <= to; i++) {
				if (checked) next.add(visibleThreadIds[i]);
				else next.delete(visibleThreadIds[i]);
			}
		} else if (checked) {
			next.add(id);
		} else {
			next.delete(id);
		}
		selected = [...next];
		lastIdx = idx;
	}

	function clearSelection() {
		selected = [];
		lastIdx = null;
		selectMode = false;
	}

	async function runEmailBulk(op: 'done' | 'open' | 'read' | 'unread') {
		if (!activeSelected.length || bulkBusy) return;
		bulkBusy = true;
		try {
			const fd = new FormData();
			fd.set('op', op);
			for (const id of activeSelected) fd.append('id', String(id));
			const res = await fetch('/email/bulk', { method: 'POST', body: fd, headers: { accept: 'application/json' } });
			if (res.ok) {
				const movedCurrentOut =
					current !== null &&
					activeSelected.includes(current) &&
					((op === 'done' && data.show === 'open') || (op === 'open' && data.show === 'done'));
				selected = [];
				lastIdx = null;
				selectMode = false;
				if (movedCurrentOut) {
					await goto(data.show === 'open' ? '/email' : '/email?show=done');
				} else {
					await invalidateAll();
				}
			}
		} finally {
			bulkBusy = false;
		}
	}

	const threadHref = (id: number) => (data.q ? `/email/${id}?q=${encodeURIComponent(data.q)}` : `/email/${id}`);
	onNavigate(({ to, type }) => {
		if (type !== 'link' || !to?.route.id?.startsWith('/(app)/email') || to.url.hash) return;
		const toPane = Boolean(to.params?.id || to.route.id === '/(app)/email/new');
		const fromPane = current !== null || composing;
		if (getComputedStyle(listPane).position === 'sticky') {
			if (toPane) disableScrollHandling();
		} else if (!fromPane && toPane) {
			mobileList = { folder: data.show, y: window.scrollY };
		} else if (fromPane && !toPane && mobileList?.folder === (to.url.searchParams.get('show') ?? 'open')) {
			const y = mobileList.y;
			return () => window.scrollTo(0, y);
		}
	});
	// Outlook's day headings over a list, for conversations and for the Sent folder alike.
	function byDay<T>(rows: T[], when: (row: T) => string) {
		const out: { label: string; rows: T[] }[] = [];
		for (const r of rows) {
			const label = dayGroup(when(r), data.zone);
			if (out.at(-1)?.label !== label) out.push({ label, rows: [] });
			out.at(-1)!.rows.push(r);
		}
		return out;
	}
	const groups = $derived(byDay(data.threads, (t) => t.last_at));
	const sentGroups = $derived(byDay(data.sent, (r) => r.created_at));
	const folders: ['open' | 'done' | 'sent', string][] = [['open', 'Open'], ['done', 'Done'], ['sent', 'Sent']];
	const clip = 'm21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48';
</script>

<div class="mail-wrap">
	<div class="mail" class:reading={current !== null || composing} class:sending={data.show === 'sent' && current === null && !composing}>
		<div class="head">
			<PageHead title="Email">
				{#snippet actions()}
					<a class="btn primary" href={data.show === 'open' ? '/email/new' : `/email/new?show=${data.show}`} aria-current={composing ? 'page' : undefined}>Send email</a>
				{/snippet}
			</PageHead>
		</div>
		{#key data.show}
			<section bind:this={listPane} class="list-pane card" aria-label="Email">
				<div class="list-tabs">
					<div class="list-tabs-row">
						<Tabs label="Folder" options={folders} current={data.show} href={(v) => (v === 'open' ? '/email' : `/email?show=${v}`)} />
						{#if data.show === 'sent'}
							<button
								type="button"
								class="btn small ghost select-toggle"
								class:active={data.showAuto}
								title={data.showAuto ? 'Hide automatic Hub emails (reminders, meeting notices, etc.)' : 'Show automatic Hub emails'}
								onclick={toggleAutoSent}
							>
								{data.showAuto ? 'Hide auto' : 'Show auto'}
							</button>
						{:else if data.threads.length > 0}
							<button
								type="button"
								class="btn small ghost select-toggle"
								class:active={selectMode || activeSelected.length > 0}
								onclick={() => (selectMode || activeSelected.length ? clearSelection() : (selectMode = true))}
							>
								{selectMode || activeSelected.length ? 'Done' : 'Select'}
							</button>
						{/if}
					</div>
					<form class="mail-search" method="get" action="/email" onsubmit={submitSearch}>
						{#if data.show !== 'open'}<input type="hidden" name="show" value={data.show} />{/if}
						{#if data.show === 'sent' && data.showAuto}<input type="hidden" name="auto" value="1" />{/if}
						<input
							type="search"
							name="q"
							bind:value={searchText}
							placeholder="Search emails…"
							aria-label="Search emails"
						/>
						{#if data.q}
							<button type="button" class="icon-btn small" onclick={clearSearch} aria-label="Clear search" title="Clear">×</button>
						{/if}
					</form>
					{#if data.q}
						<p class="muted small" style="margin: 6px 2px 0;">
							{data.show === 'sent' ? data.sent.length : data.threads.length} matching “{data.q}”
						</p>
					{/if}
					{#if selectMode || activeSelected.length > 0}
						<div class="mail-bulk-bar">
							<label class="check small" style="margin: 0;">
								<input
									type="checkbox"
									checked={allSelected}
									onchange={(e) => (selected = e.currentTarget.checked ? [...visibleThreadIds] : [])}
								/>
								<span>{activeSelected.length ? `${activeSelected.length} selected` : 'All'}</span>
							</label>
							{#if activeSelected.length > 0}
								<div class="mail-bulk-actions">
									{#if data.show !== 'done'}
										<button type="button" class="btn small primary" disabled={bulkBusy} onclick={() => runEmailBulk('done')}>Mark done</button>
									{:else}
										<button type="button" class="btn small primary" disabled={bulkBusy} onclick={() => runEmailBulk('open')}>Reopen</button>
									{/if}
									<button type="button" class="btn small" disabled={bulkBusy} onclick={() => runEmailBulk('read')}>Read</button>
								</div>
							{/if}
						</div>
					{/if}
				</div>
				{#if data.show === 'sent'}
					{#each sentGroups as g (g.label)}
						<h2 class="group">{g.label}</h2>
						<ul class="rows">
							{#each g.rows as r (r.id)}
								<li>
									<a href={sentHref(r)} class="row" aria-current={r.id === activeSentId ? 'page' : undefined}>
										<span class="pic" style="--hue: {avatarHue(r.to_email)}" aria-hidden="true">{initials(r.to_email.split(/[\s,]/)[0])}</span>
										<span class="sender">{r.to_email}</span>
										<time class="when" datetime={r.created_at}>{listDate(r.created_at, data.zone)}</time>
										<span class="subject">{r.subject}</span>
										<span class="preview">{#if r.status !== 'sent'}<span class="pill mail-{r.status}">{r.status}</span> {/if}{r.kind === 'inbox' ? '' : r.kind}</span>
									</a>
								</li>
							{/each}
						</ul>
					{:else}
						<div class="list-empty"><Empty>No emails yet.</Empty></div>
					{/each}
				{:else if data.threads.length}
					{#each groups as g (g.label)}
						<h2 class="group">{g.label}</h2>
						<ul class="rows">
							{#each g.rows as t (t.id)}
								<li
									class="row-wrap"
									class:is-selected={selectedSet.has(t.id)}
									class:is-selecting={selectMode || activeSelected.length > 0}
								>
									{#if selectMode || activeSelected.length > 0}
										<label class="mail-check">
											<input
												type="checkbox"
												aria-label="Select {t.subject}"
												checked={selectedSet.has(t.id)}
												onclick={(e) => toggleThread(t.id, e.currentTarget.checked, e.shiftKey)}
											/>
										</label>
									{/if}
									<a
										href={threadHref(t.id)}
										class="row"
										class:unread={t.unread && t.status === 'open' && t.id !== current}
										aria-current={t.id === current ? 'page' : undefined}
										onclick={(e) => handleThreadRowClick(e, t.id)}
									>
										<span class="pic" style="--hue: {avatarHue(t.who)}" aria-hidden="true">{initials(t.who)}</span>
										<span class="sender">{t.who}{#if t.count > 1}<span class="sender-n"> {t.count}</span>{/if}</span>
										<time class="when" datetime={t.last_at}>{listDate(t.last_at, data.zone)}</time>
										<span class="subject">{t.subject}</span>
										{#if t.files}
											<svg class="clip" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="Has files"><path d={clip} /></svg>
										{/if}
										<span class="preview">{t.preview}</span>
									</a>
								</li>
							{/each}
						</ul>
					{/each}
				{:else}
					<div class="list-empty"><Empty>{data.show === 'done' ? 'Nothing marked done yet.' : 'No email waiting.'}</Empty></div>
				{/if}
			</section>
		{/key}
		{#key page.url.pathname}
			<section class="read-pane">{@render children()}</section>
		{/key}
	</div>
</div>

<style>
	.mail-wrap {
		container-type: inline-size;
	}
	.mail {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0 16px;
		align-items: start;
	}
	/* One pane at a time on a narrow screen: the list, or the conversation. */
	.mail.reading .head,
	.mail.reading .list-pane,
	.mail:not(.reading) .read-pane {
		display: none;
	}
	/* The Sent folder's reading pane says how email is connected; a phone shows it over the list. */
	.mail.sending .read-pane {
		display: block;
		order: -1;
		margin-bottom: 16px;
	}
	.mail.sending .head {
		order: -2;
	}
	@container (min-width: 760px) {
		.mail.sending .read-pane {
			order: 0;
			margin-bottom: 0;
		}
		.mail {
			grid-template-columns: minmax(270px, 340px) minmax(0, 1fr);
		}
		.head {
			grid-column: 1 / -1;
		}
		.mail.reading .head,
		.mail.reading .list-pane,
		.mail:not(.reading) .read-pane {
			display: block;
		}
		/* Each pane scrolls on its own, like Outlook's. */
		.list-pane,
		.read-pane {
			position: sticky;
			top: 16px;
			max-height: calc(100dvh - 32px);
			overflow-y: auto;
			overflow-x: hidden;
			overscroll-behavior: contain;
		}
	}
	.list-pane {
		padding: 0;
		overflow: hidden;
	}
	@container (min-width: 760px) {
		.list-pane {
			overflow-y: auto;
			overflow-x: hidden;
		}
	}
	.list-tabs {
		position: sticky;
		top: 0;
		z-index: 1;
		padding: 12px 12px 10px;
		background: var(--surface);
		border-bottom: 1px solid var(--line);
	}
	.group {
		margin: 0;
		padding: 12px 14px 4px;
		font: 600 12.5px/1.4 var(--sans);
		color: var(--muted);
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.row {
		display: grid;
		grid-template-columns: 32px minmax(0, 1fr) auto;
		column-gap: 10px;
		row-gap: 1px;
		align-items: baseline;
		padding: 9px 12px 9px 9px;
		border-left: 3px solid transparent;
		border-bottom: 1px solid var(--line);
		color: inherit;
		text-decoration: none;
	}
	.row:hover {
		background: var(--surface-2);
	}
	.row[aria-current='page'] {
		background: var(--surface-3);
	}
	.pic {
		grid-row: 1 / span 3;
		align-self: start;
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		margin-top: 2px;
		border-radius: 50%;
		background: oklch(0.46 0.09 var(--hue));
		color: #fff;
		font: 600 12.5px/1 var(--sans);
	}
	.sender,
	.subject,
	.preview {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sender {
		font-size: 14.5px;
	}
	.sender-n {
		margin-left: 4px;
		color: var(--muted);
		font-weight: 400;
	}
	.when {
		font-size: 12.5px;
		color: var(--muted);
		white-space: nowrap;
	}
	.subject {
		grid-column: 2;
		font-size: 13.5px;
	}
	.clip {
		grid-column: 3;
		justify-self: end;
		align-self: center;
		color: var(--muted);
	}
	.preview {
		grid-column: 2 / -1;
		font-size: 13px;
		color: var(--muted);
	}
	/* Unread, as in Outlook: a bar on the left, the sender bold, the subject bold in the accent color. */
	.row.unread {
		border-left-color: var(--accent);
	}
	.row.unread .sender {
		font-weight: 650;
	}
	.row.unread .subject {
		font-weight: 650;
		color: var(--accent);
	}
	.list-empty {
		padding: 16px;
	}
	.list-tabs-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.select-toggle.active {
		color: var(--accent);
	}
	.mail-search {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-top: 8px;
	}
	.mail-search input {
		flex: 1;
		min-width: 0;
		min-height: 34px;
		padding: 5px 10px;
		font-size: 13.5px;
	}
	.mail-bulk-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-top: 8px;
		padding-top: 8px;
		border-top: 1px solid var(--line);
	}
	.mail-bulk-actions {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.row-wrap {
		display: flex;
		align-items: stretch;
	}
	.row-wrap > .row {
		flex: 1;
		min-width: 0;
	}
	.row-wrap.is-selecting {
		cursor: pointer;
		user-select: none;
	}
	.row-wrap.is-selected {
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.mail-check {
		display: flex;
		align-items: center;
		padding: 0 4px 0 10px;
		border-bottom: 1px solid var(--line);
		cursor: pointer;
	}
</style>
