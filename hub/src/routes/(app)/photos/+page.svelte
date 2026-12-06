<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import Menu from '$lib/components/Menu.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	// The upload form stays out of the way until someone asks for it.
	let uploadOpen = $state(false);
	let uploading = $state(false);
	let uploadStatus = $state('');
	let uploadError = $state('');
	let uploadGroup = $state('');
	let uploadTeamId = $state('');
	let selectedPhotos = $state<Set<string>>(new Set());
	let groupNameInput = $state('');
	let groupBusy = $state(false);
	let renamingGroup = $state<string | null>(null);
	let renameGroupInput = $state('');
	let copiedKey = $state<string | null>(null);
	let websiteBusyKey = $state<string | null>(null);

	async function setWebsitePhotos(keys: string[], show: boolean, singleKey?: string) {
		if (!keys.length || groupBusy || websiteBusyKey) return;
		if (singleKey) websiteBusyKey = singleKey;
		else groupBusy = true;
		uploadError = '';
		try {
			const fd = new FormData();
			fd.set('op', 'website-photos');
			fd.set('keys', keys.join(','));
			fd.set('show', show ? '1' : '0');
			const res = await fetch('/photos', {
				method: 'POST',
				body: fd,
				headers: { Accept: 'application/json' }
			});
			if (!res.ok) {
				uploadError = 'Could not update website visibility.';
				return;
			}
			if (!singleKey) clearPhotoSelection();
			await invalidateAll();
		} finally {
			websiteBusyKey = null;
			groupBusy = false;
		}
	}

	async function setWebsitePhotoTeam(key: string, teamId: string) {
		if (websiteBusyKey) return;
		websiteBusyKey = key;
		uploadError = '';
		try {
			const fd = new FormData();
			fd.set('op', 'website-photo-team');
			fd.set('key', key);
			fd.set('website_team_id', teamId);
			const res = await fetch('/photos', {
				method: 'POST',
				body: fd,
				headers: { Accept: 'application/json' }
			});
			if (!res.ok) {
				uploadError = 'Could not update website team.';
				return;
			}
			await invalidateAll();
		} finally {
			websiteBusyKey = null;
		}
	}

	async function copyPublicPhotoUrl(key: string) {
		const publicUrl = `${data.origin.replace(/\/+$/, '')}/api/site/photo/${key}`;
		await navigator.clipboard.writeText(publicUrl).catch(() => {});
		copiedKey = `public:${key}`;
		setTimeout(() => {
			if (copiedKey === `public:${key}`) copiedKey = null;
		}, 2000);
	}

	async function copyShareLink(id: string, params: Record<string, string>) {
		const fd = new FormData();
		fd.set('op', 'share-link');
		for (const [k, v] of Object.entries(params)) fd.set(k, v);
		const res = await fetch('/photos', {
			method: 'POST',
			body: fd,
			headers: { Accept: 'application/json' }
		});
		if (!res.ok) return;
		const payload = (await res.json().catch(() => null)) as { url?: string } | null;
		if (!payload?.url) return;
		await navigator.clipboard.writeText(payload.url).catch(() => {});
		copiedKey = id;
		setTimeout(() => {
			if (copiedKey === id) copiedKey = null;
		}, 2000);
	}

	function formatPhotoDayDate(takenAt: string, updatedAt: string): string {
		const raw = (takenAt || updatedAt || '').trim();
		const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
		if (!m) return '';
		const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
		if (Number.isNaN(d.getTime())) return '';
		return d.toLocaleDateString('en-US', {
			weekday: 'short',
			month: 'short',
			day: 'numeric',
			year: 'numeric',
			timeZone: 'UTC'
		});
	}

	const existingPhotoGroups = $derived.by(() => {
		const names = new Set<string>();
		for (const p of data.photos) {
			if (p.photo_group) names.add(p.photo_group);
		}
		return [...names].sort((a, b) => a.localeCompare(b));
	});

	const groupedPhotos = $derived.by(() => {
		const byGroup = new Map<string, typeof data.photos>();
		const ungrouped: typeof data.photos = [];
		for (const p of data.photos) {
			if (p.photo_group) {
				const list = byGroup.get(p.photo_group) ?? [];
				list.push(p);
				byGroup.set(p.photo_group, list);
			} else {
				ungrouped.push(p);
			}
		}
		const named = [...byGroup.entries()].map(([name, items]) => ({
			name,
			items,
			dateLabel: formatPhotoDayDate(items[0]?.taken_at ?? '', items[0]?.updated_at ?? ''),
			canManage: items.some((i) => i.canManage)
		}));
		return { named, ungrouped };
	});

	function togglePhotoSelect(key: string) {
		const next = new Set(selectedPhotos);
		if (next.has(key)) next.delete(key);
		else next.add(key);
		selectedPhotos = next;
	}

	function clearPhotoSelection() {
		selectedPhotos = new Set();
		groupNameInput = '';
	}

	async function applyPhotoGroup(name: string) {
		if (!selectedPhotos.size || groupBusy) return;
		groupBusy = true;
		uploadError = '';
		try {
			const fd = new FormData();
			fd.set('op', 'group-photos');
			fd.set('keys', [...selectedPhotos].join(','));
			fd.set('photo_group', name.trim());
			const res = await fetch('/photos', {
				method: 'POST',
				body: fd,
				headers: { Accept: 'application/json' }
			});
			if (!res.ok) {
				uploadError = 'Could not update photo group.';
				return;
			}
			clearPhotoSelection();
			await invalidateAll();
		} finally {
			groupBusy = false;
		}
	}

	async function submitGroupRename(oldName: string) {
		if (groupBusy) return;
		groupBusy = true;
		uploadError = '';
		try {
			const fd = new FormData();
			fd.set('op', 'rename-group');
			fd.set('old_group', oldName);
			fd.set('new_group', renameGroupInput.trim());
			const res = await fetch('/photos', {
				method: 'POST',
				body: fd,
				headers: { Accept: 'application/json' }
			});
			if (!res.ok) {
				uploadError = 'Could not rename photo group.';
				return;
			}
			renamingGroup = null;
			renameGroupInput = '';
			await invalidateAll();
		} finally {
			groupBusy = false;
		}
	}

	async function handleUpload(e: SubmitEvent) {
		e.preventDefault();
		const form = e.currentTarget as HTMLFormElement;
		const input = form.querySelector<HTMLInputElement>('input[type="file"]');
		const files = input?.files ? Array.from(input.files) : [];
		if (!files.length || uploading) return;

		uploading = true;
		uploadError = '';
		let uploaded = 0;
		const failed: string[] = [];

		try {
			for (let i = 0; i < files.length; i++) {
				const file = files[i];
				uploadStatus = `Uploading ${i + 1} of ${files.length}: ${file.name}…`;
				const fd = new FormData();
				fd.set('file', file);
				if (uploadTeamId) fd.set('team_id', uploadTeamId);
				if (uploadGroup.trim()) fd.set('photo_group', uploadGroup.trim());
				const res = await fetch('/photos', {
					method: 'POST',
					body: fd,
					headers: { Accept: 'application/json' }
				});
				if (!res.ok) {
					const payload = await res.json().catch(() => ({}));
					const reason = payload?.error === 'too-large' ? 'over 20 MB limit' : payload?.error === 'files-full' ? 'storage full' : 'upload failed';
					failed.push(`${file.name} (${reason})`);
				} else {
					uploaded++;
				}
			}
			form.reset();
			uploadGroup = '';
			if (failed.length) {
				uploadError = `Uploaded ${uploaded} of ${files.length}. Failed: ${failed.join(', ')}`;
			}
			await invalidateAll();
		} finally {
			uploading = false;
			uploadStatus = '';
		}
	}
</script>

<PageHead title="Photos" sub="{data.photos.length} {data.photos.length === 1 ? 'photo' : 'photos'}">
	{#snippet actions()}
		<button type="button" class="btn" onclick={() => copyShareLink('gallery', { kind: 'photos' })}>
			{copiedKey === 'gallery' ? 'Copied link!' : 'Share link'}
		</button>
		{#if data.canUpload}
			<button type="button" class="btn primary" aria-expanded={uploadOpen} aria-controls="photos-upload" onclick={() => (uploadOpen = !uploadOpen)}>Upload photos</button>
		{/if}
	{/snippet}
</PageHead>

<section class="stack">
	{#if data.canUpload && (uploadOpen || uploading || uploadError)}
		<div class="card photos-upload-card" id="photos-upload">
			<form class="photos-upload-form" method="post" action="/photos" enctype="multipart/form-data" onsubmit={handleUpload}>
				<input type="file" name="file" accept="image/*" multiple required disabled={uploading} aria-label="Choose photos to upload" />
				<input
					type="text"
					name="photo_group"
					list="photo-group-options"
					placeholder="Group name (optional)…"
					maxlength={120}
					bind:value={uploadGroup}
					disabled={uploading}
					aria-label="Photo group name"
				/>
				{#if data.places.length > 1}
					<select name="team_id" bind:value={uploadTeamId} disabled={uploading} aria-label="Visibility">
						{#each data.places as place}
							<option value={place.id === null ? '' : String(place.id)}>{place.name}</option>
						{/each}
					</select>
				{/if}
				<button class="btn primary small" disabled={uploading}>
					{uploading ? 'Uploading…' : 'Upload'}
				</button>
			</form>
			{#if uploadStatus}<p class="hint" style="margin: 8px 0 0;">{uploadStatus}</p>{/if}
			{#if uploadError}<p class="upload-error" role="alert">{uploadError}</p>{/if}
		</div>
	{/if}

	<datalist id="photo-group-options">
		{#each existingPhotoGroups as g}
			<option value={g}></option>
		{/each}
	</datalist>

	{#if selectedPhotos.size > 0}
		<div class="photo-group-bar card">
			<span class="photo-group-count">{selectedPhotos.size} selected</span>
			<input
				type="text"
				list="photo-group-options"
				placeholder="Group name…"
				maxlength={120}
				bind:value={groupNameInput}
				disabled={groupBusy}
				aria-label="Name for selected photo group"
			/>
			<button type="button" class="btn primary small" disabled={groupBusy || !groupNameInput.trim()} onclick={() => applyPhotoGroup(groupNameInput)}>
				Name group
			</button>
			<button type="button" class="btn small" disabled={groupBusy} onclick={() => applyPhotoGroup('')}>
				Ungroup
			</button>
			{#if data.canPublishWebsite}
				<button type="button" class="btn small" disabled={groupBusy} onclick={() => setWebsitePhotos([...selectedPhotos], true)}>
					Show on website
				</button>
				<button type="button" class="btn small" disabled={groupBusy} onclick={() => setWebsitePhotos([...selectedPhotos], false)}>
					Hide from website
				</button>
			{/if}
			<button type="button" class="btn ghost small" disabled={groupBusy} onclick={clearPhotoSelection}>
				Clear
			</button>
		</div>
	{/if}

	<!-- A named group says its date once, in its heading; a loose photo says its own. -->
	{#snippet photoCard(f: (typeof data.photos)[number], inGroup: boolean)}
		{@const dateStr = inGroup ? '' : formatPhotoDayDate(f.taken_at, f.updated_at)}
		<figure class="photo-card" class:selected={selectedPhotos.has(f.key)}>
			{#if f.canManage || data.canPublishWebsite}
				<label class="photo-select" title="Select photo">
					<input type="checkbox" checked={selectedPhotos.has(f.key)} onchange={() => togglePhotoSelect(f.key)} />
				</label>
			{/if}
			{#if data.canPublishWebsite}
				<button
					type="button"
					class="photo-web-toggle"
					class:active={f.show_on_website}
					disabled={websiteBusyKey === f.key}
					title={f.show_on_website ? 'Shown on public website — click to hide' : 'Click to show on public website'}
					onclick={() => setWebsitePhotos([f.key], !f.show_on_website, f.key)}
				>
					{f.show_on_website ? 'On website' : 'Website'}
				</button>
			{:else if f.show_on_website}
				<span class="photo-web-badge">On website</span>
			{/if}
			<a href="/files/{f.key}?inline=1" target="_blank" rel="noopener noreferrer" class="photo-thumb-link">
				<img src="/files/{f.key}?inline=1" alt={f.name} title={f.name} loading="lazy" />
			</a>
			<!-- One line under the photo; what you can do with it sits behind one "⋯". -->
			<figcaption>
				<span class="photo-meta">
					{dateStr}{#if f.team_name}{dateStr ? ' · ' : ''}{#if f.team_id}<a href="/teams/{f.team_id}">{f.team_name}</a>{:else}{f.team_name}{/if}{/if}
				</span>
				{#if data.canPublishWebsite && f.show_on_website}
					<select
						class="photo-web-team"
						aria-label="Website team for {f.name}"
						value={f.website_team_id ? String(f.website_team_id) : ''}
						disabled={websiteBusyKey === f.key}
						onchange={(e) => setWebsitePhotoTeam(f.key, (e.currentTarget as HTMLSelectElement).value)}
					>
						<option value="">No team page</option>
						{#each data.websiteTeams as wt (wt.id)}
							<option value={String(wt.id)}>{wt.name}</option>
						{/each}
					</select>
				{/if}
				<Menu label="Options for {f.name}">
					<a class="item" href="/files/{f.key}">Download</a>
					<button type="button" class="item" onclick={() => copyShareLink(`photo:${f.key}`, { kind: 'photo', key: f.key })}>
						{copiedKey === `photo:${f.key}` ? 'Link copied' : 'Copy share link'}
					</button>
					{#if data.canPublishWebsite}
						<button type="button" class="item" onclick={() => setWebsitePhotos([f.key], !f.show_on_website, f.key)}>
							{f.show_on_website ? 'Hide from website' : 'Show on website'}
						</button>
						{#if f.show_on_website}
							<button type="button" class="item" onclick={() => copyPublicPhotoUrl(f.key)}>
								{copiedKey === `public:${f.key}` ? 'Public URL copied' : 'Copy public website URL'}
							</button>
						{/if}
					{/if}
					{#if f.canManage}
						<form method="post" action="/files/{f.key}/remove">
							<input type="hidden" name="back" value="/photos" />
							<button class="item danger">Remove</button>
						</form>
					{/if}
				</Menu>
			</figcaption>
		</figure>
	{/snippet}

	{#if data.photos.length === 0}
		<div class="card">
			<p class="hint" style="margin: 0;">No photos yet.</p>
		</div>
	{:else}
		{#each groupedPhotos.named as grp (grp.name)}
			<section class="photo-group-section">
				<div class="photo-group-head">
					{#if renamingGroup === grp.name}
						<form
							class="photo-group-rename"
							onsubmit={(e) => {
								e.preventDefault();
								submitGroupRename(grp.name);
							}}
						>
							<input type="text" maxlength={120} bind:value={renameGroupInput} disabled={groupBusy} aria-label="Rename group" />
							<button class="btn primary small" disabled={groupBusy}>Save</button>
							<button type="button" class="btn ghost small" onclick={() => (renamingGroup = null)}>Cancel</button>
						</form>
					{:else}
						<div class="photo-group-title">
							<h3>{grp.name}</h3>
							<span class="photo-group-meta">
								{grp.items.length} {grp.items.length === 1 ? 'photo' : 'photos'}{#if grp.dateLabel}{' · '}{grp.dateLabel}{/if}
							</span>
						</div>
						<div class="photo-group-actions">
							<button type="button" class="btn ghost small" onclick={() => copyShareLink(`group:${grp.name}`, { kind: 'photo-group', group: grp.name })}>
								{copiedKey === `group:${grp.name}` ? 'Copied!' : 'Share'}
							</button>
							{#if grp.canManage}
								<button
									type="button"
									class="btn ghost small"
									onclick={() => {
										renamingGroup = grp.name;
										renameGroupInput = grp.name;
									}}
								>
									Rename
								</button>
							{/if}
						</div>
					{/if}
				</div>
				<div class="photo-grid">
					{#each grp.items as f (f.key)}
						{@render photoCard(f, true)}
					{/each}
				</div>
			</section>
		{/each}

		{#if groupedPhotos.ungrouped.length > 0}
			{#if groupedPhotos.named.length > 0}
				<div class="photo-group-head">
					<div class="photo-group-title">
						<h3>Ungrouped</h3>
						<span class="photo-group-meta">{groupedPhotos.ungrouped.length}</span>
					</div>
				</div>
			{/if}
			<div class="photo-grid">
				{#each groupedPhotos.ungrouped as f (f.key)}
					{@render photoCard(f, false)}
				{/each}
			</div>
		{/if}
	{/if}
</section>

<style>
	.photos-upload-card {
		padding: 14px 16px;
	}
	.photos-upload-form {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.photos-upload-form input[type='file'] {
		max-width: 240px;
	}
	.photos-upload-form input[type='text'] {
		flex: 1 1 180px;
		max-width: 240px;
	}
	.upload-error {
		margin: 8px 0 0;
		color: #f87171;
		font-size: 0.85rem;
	}
	.photo-group-bar {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
		padding: 10px 14px;
		border-color: var(--accent);
	}
	.photo-group-count {
		font-weight: 600;
		font-size: 0.88rem;
		margin-right: 4px;
	}
	.photo-group-bar input[type='text'] {
		flex: 1 1 180px;
		max-width: 260px;
	}
	.photo-group-section {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.photo-group-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding-top: 6px;
		border-top: 1px solid var(--line);
	}
	.photo-group-title {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 8px;
	}
	.photo-group-title h3 {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
	}
	.photo-group-meta {
		font-size: 0.82rem;
		color: var(--muted);
	}
	.photo-group-rename {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.photo-group-actions {
		display: flex;
		gap: 6px;
		align-items: center;
	}
	.photo-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
		gap: 12px;
	}
	.photo-card {
		position: relative;
		margin: 0;
		display: flex;
		flex-direction: column;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--surface);
	}
	.photo-card.selected {
		border-color: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}
	.photo-select {
		position: absolute;
		top: 8px;
		left: 8px;
		z-index: 2;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 26px;
		border-radius: 6px;
		background: rgba(12, 12, 14, 0.78);
		border: 1px solid rgba(255, 255, 255, 0.25);
		cursor: pointer;
	}
	.photo-select input {
		margin: 0;
		cursor: pointer;
	}
	.photo-web-toggle,
	.photo-web-badge {
		position: absolute;
		top: 8px;
		right: 8px;
		z-index: 2;
		padding: 3px 8px;
		border-radius: 999px;
		font-size: 0.72rem;
		font-weight: 600;
		line-height: 1.3;
		background: rgba(12, 12, 14, 0.78);
		color: #d4d4d8;
		border: 1px solid rgba(255, 255, 255, 0.22);
	}
	.photo-web-toggle {
		cursor: pointer;
		transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
	}
	.photo-web-toggle:hover {
		border-color: rgba(255, 255, 255, 0.45);
		color: #fff;
	}
	.photo-web-toggle.active,
	.photo-web-badge {
		background: rgba(197, 5, 12, 0.9);
		border-color: rgba(255, 255, 255, 0.35);
		color: #fff;
	}
	.photo-thumb-link {
		display: block;
		aspect-ratio: 4 / 3;
		background: #0a0a0c;
		/* The card itself can't clip (its menu opens past its edge), so the photo rounds its own top corners. */
		border-radius: 9px 9px 0 0;
		overflow: hidden;
	}
	.photo-thumb-link img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.photo-card figcaption {
		padding: 6px 6px 6px 12px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-width: 0;
	}
	.photo-meta {
		font-size: 0.8rem;
		color: var(--muted);
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.photo-card :global(.menu .icon-btn) {
		width: 30px;
		height: 30px;
	}
	.photo-web-team {
		max-width: 118px;
		padding: 2px 6px;
		font-size: 0.74rem;
		border-radius: 6px;
		border: 1px solid var(--line);
		background: var(--bg);
		color: var(--fg);
	}
</style>
