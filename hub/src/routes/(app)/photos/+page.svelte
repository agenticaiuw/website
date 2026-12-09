<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import PageHead from '$lib/components/PageHead.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let uploadOpen = $state(false), uploading = $state(false), uploadStatus = $state(''), uploadError = $state('');
	let uploadGroup = $state(''), uploadTeamId = $state(''), selected = $state<Set<string>>(new Set()), groupNameInput = $state('');
	let busy = $state(false), renamingGroup = $state<string | null>(null), renameInput = $state(''), copiedKey = $state<string | null>(null), busyKey = $state<string | null>(null);

	const fmtDate = (taken: string, updated: string) => {
		const m = (taken || updated || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
		if (!m) return '';
		const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
		return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
	};

	async function postPhotos(fields: Record<string, string>) {
		const fd = new FormData();
		for (const [k, v] of Object.entries(fields)) fd.set(k, v);
		return fetch('/photos', { method: 'POST', body: fd, headers: { Accept: 'application/json' } });
	}

	async function flashCopy(id: string, text: string) {
		await navigator.clipboard.writeText(text).catch(() => {});
		copiedKey = id;
		setTimeout(() => copiedKey === id && (copiedKey = null), 2000);
	}

	async function copyShareLink(id: string, params: Record<string, string>) {
		const res = await postPhotos({ op: 'share-link', ...params });
		const payload = res.ok ? ((await res.json().catch(() => null)) as { url?: string } | null) : null;
		if (payload?.url) await flashCopy(id, payload.url);
	}

	async function runOp(fields: Record<string, string>, errMsg: string, opts: { singleKey?: string; onOk?: () => void } = {}) {
		if (busy || busyKey) return;
		opts.singleKey ? (busyKey = opts.singleKey) : (busy = true);
		uploadError = '';
		try {
			const res = await postPhotos(fields);
			if (!res.ok) return void (uploadError = errMsg);
			opts.onOk?.();
			await invalidateAll();
		} finally { busyKey = null; busy = false; }
	}

	const setWebsitePhotos = (keys: string[], show: boolean, singleKey?: string) =>
		keys.length && runOp({ op: 'website-photos', keys: keys.join(','), show: show ? '1' : '0' }, 'Could not update website visibility.', { singleKey, onOk: !singleKey ? () => ((selected = new Set()), (groupNameInput = '')) : undefined });

	const existingGroups = $derived([...new Set(data.photos.map((p) => p.photo_group).filter(Boolean))].sort((a, b) => a.localeCompare(b)));
	const grouped = $derived.by(() => {
		const byGroup = new Map<string, typeof data.photos>(), ungrouped: typeof data.photos = [];
		for (const p of data.photos) p.photo_group ? (byGroup.get(p.photo_group) ?? byGroup.set(p.photo_group, []).get(p.photo_group)!).push(p) : ungrouped.push(p);
		return { named: [...byGroup.entries()].map(([name, items]) => ({ name, items, dateLabel: fmtDate(items[0]?.taken_at ?? '', items[0]?.updated_at ?? ''), canManage: items.some((i) => i.canManage) })), ungrouped };
	});

	async function handleUpload(e: SubmitEvent) {
		e.preventDefault();
		const form = e.currentTarget as HTMLFormElement;
		const files = Array.from(form.querySelector<HTMLInputElement>('input[type="file"]')?.files ?? []);
		if (!files.length || uploading) return;
		uploading = true; uploadError = '';
		let ok = 0; const failed: string[] = [];
		try {
			for (let i = 0; i < files.length; i++) {
				uploadStatus = `Uploading ${i + 1}/${files.length}: ${files[i].name}…`;
				const fd = new FormData();
				fd.set('file', files[i]);
				if (uploadTeamId) fd.set('team_id', uploadTeamId);
				if (uploadGroup.trim()) fd.set('photo_group', uploadGroup.trim());
				const res = await fetch('/photos', { method: 'POST', body: fd, headers: { Accept: 'application/json' } });
				if (res.ok) ok++;
				else {
					const err = ((await res.json().catch(() => ({}))) as { error?: string }).error;
					failed.push(`${files[i].name} (${err === 'too-large' ? '>20 MB' : err === 'files-full' ? 'storage full' : 'failed'})`);
				}
			}
			form.reset(); uploadGroup = '';
			if (failed.length) uploadError = `Uploaded ${ok}/${files.length}. Failed: ${failed.join(', ')}`;
			await invalidateAll();
		} finally { uploading = false; uploadStatus = ''; }
	}
</script>

<PageHead title="Photos" sub="{data.photos.length} {data.photos.length === 1 ? 'photo' : 'photos'}">
	{#snippet actions()}
		<button type="button" class="btn" onclick={() => copyShareLink('gallery', { kind: 'photos' })}>{copiedKey === 'gallery' ? 'Copied!' : 'Share link'}</button>
		{#if data.canUpload}<button type="button" class="btn primary" onclick={() => (uploadOpen = !uploadOpen)}>Upload photos</button>{/if}
	{/snippet}
</PageHead>

<section class="stack">
	{#if data.canUpload && (uploadOpen || uploading || uploadError)}
		<div class="card" style="padding:14px 16px;">
			<form class="p-bar" method="post" action="/photos" enctype="multipart/form-data" onsubmit={handleUpload}>
				<input type="file" name="file" accept="image/*" multiple required disabled={uploading} style="max-width:240px;" />
				<input type="text" name="photo_group" list="photo-group-options" placeholder="Group name (optional)…" maxlength={120} bind:value={uploadGroup} disabled={uploading} style="flex:1 1 180px;max-width:240px;" />
				{#if data.places.length > 1}
					<select name="team_id" bind:value={uploadTeamId} disabled={uploading} aria-label="Visibility">
						{#each data.places as p}<option value={p.id === null ? '' : String(p.id)}>{p.name}</option>{/each}
					</select>
				{/if}
				<button class="btn primary small" disabled={uploading}>{uploading ? 'Uploading…' : 'Upload'}</button>
			</form>
			{#if uploadStatus}<p class="hint" style="margin:8px 0 0;">{uploadStatus}</p>{/if}
			{#if uploadError}<p class="bad small" style="margin:8px 0 0;" role="alert">{uploadError}</p>{/if}
		</div>
	{/if}

	<datalist id="photo-group-options">{#each existingGroups as g}<option value={g}></option>{/each}</datalist>

	{#if selected.size}
		<div class="p-bar card" style="padding:10px 14px;border-color:var(--accent);">
			<strong class="small">{selected.size} selected</strong>
			<input type="text" list="photo-group-options" placeholder="Group name…" maxlength={120} bind:value={groupNameInput} disabled={busy} style="flex:1 1 160px;max-width:240px;" />
			<button type="button" class="btn primary small" disabled={busy || !groupNameInput.trim()} onclick={() => runOp({ op: 'group-photos', keys: [...selected].join(','), photo_group: groupNameInput.trim() }, 'Could not update photo group.', { onOk: () => ((selected = new Set()), (groupNameInput = '')) })}>Name group</button>
			<button type="button" class="btn small" disabled={busy} onclick={() => runOp({ op: 'group-photos', keys: [...selected].join(','), photo_group: '' }, 'Could not update photo group.', { onOk: () => ((selected = new Set()), (groupNameInput = '')) })}>Ungroup</button>
			{#if data.canPublishWebsite}
				<button type="button" class="btn small" disabled={busy} onclick={() => setWebsitePhotos([...selected], true)}>Show on website</button>
				<button type="button" class="btn small" disabled={busy} onclick={() => setWebsitePhotos([...selected], false)}>Hide</button>
			{/if}
			<button type="button" class="btn ghost small" onclick={() => ((selected = new Set()), (groupNameInput = ''))}>Clear</button>
		</div>
	{/if}

	{#snippet photoCard(f: (typeof data.photos)[number], inGroup: boolean)}
		{@const dateStr = inGroup ? '' : fmtDate(f.taken_at, f.updated_at)}
		<figure class="p-card" class:selected={selected.has(f.key)}>
			{#if f.canManage || data.canPublishWebsite}
				<label class="p-sel" title="Select"><input type="checkbox" checked={selected.has(f.key)} onchange={() => { const n = new Set(selected); n.has(f.key) ? n.delete(f.key) : n.add(f.key); selected = n; }} /></label>
			{/if}
			{#if data.canPublishWebsite}
				<button type="button" class="p-web" class:active={f.show_on_website} disabled={busyKey === f.key} onclick={() => setWebsitePhotos([f.key], !f.show_on_website, f.key)}>{f.show_on_website ? 'On website' : 'Website'}</button>
			{:else if f.show_on_website}<span class="p-web active">On website</span>{/if}
			<a href="/files/{f.key}?inline=1" target="_blank" rel="noopener noreferrer" class="p-thumb"><img src="/files/{f.key}?inline=1" alt={f.name} title={f.name} loading="lazy" /></a>
			<figcaption>
				<span class="p-meta">{dateStr}{#if f.team_name}{dateStr ? ' · ' : ''}{#if f.team_id}<a href="/teams/{f.team_id}">{f.team_name}</a>{:else}{f.team_name}{/if}{/if}</span>
				{#if data.canPublishWebsite && f.show_on_website}
					<select class="p-team" aria-label="Website team" value={f.website_team_id ? String(f.website_team_id) : ''} disabled={busyKey === f.key} onchange={(e) => runOp({ op: 'website-photo-team', key: f.key, website_team_id: e.currentTarget.value }, 'Could not update website team.', { singleKey: f.key })}>
						<option value="">No team page</option>
						{#each data.websiteTeams as wt (wt.id)}<option value={String(wt.id)}>{wt.name}</option>{/each}
					</select>
				{/if}
				<details class="menu">
					<summary class="icon-btn" aria-label="Options for {f.name}" title="Options">⋯</summary>
					<div class="menu-panel">
						<a class="item" href="/files/{f.key}">Download</a>
						<button type="button" class="item" onclick={() => copyShareLink(`photo:${f.key}`, { kind: 'photo', key: f.key })}>{copiedKey === `photo:${f.key}` ? 'Link copied' : 'Copy share link'}</button>
						{#if data.canPublishWebsite}
							<button type="button" class="item" onclick={() => setWebsitePhotos([f.key], !f.show_on_website, f.key)}>{f.show_on_website ? 'Hide from website' : 'Show on website'}</button>
							{#if f.show_on_website}<button type="button" class="item" onclick={() => flashCopy(`pub:${f.key}`, `${data.origin.replace(/\/+$/, '')}/api/site/photo/${f.key}`)}>{copiedKey === `pub:${f.key}` ? 'URL copied' : 'Copy public URL'}</button>{/if}
						{/if}
						{#if f.canManage}<form method="post" action="/files/{f.key}/remove"><input type="hidden" name="back" value="/photos" /><button class="item danger">Remove</button></form>{/if}
					</div>
				</details>
			</figcaption>
		</figure>
	{/snippet}

	{#if !data.photos.length}
		<div class="card"><p class="hint" style="margin:0;">No photos yet.</p></div>
	{:else}
		{#each grouped.named as grp (grp.name)}
			<section class="stack" style="gap:10px;">
				<div class="p-ghead">
					{#if renamingGroup === grp.name}
						<form class="p-bar" onsubmit={(e) => (e.preventDefault(), runOp({ op: 'rename-group', old_group: grp.name, new_group: renameInput.trim() }, 'Could not rename group.', { onOk: () => ((renamingGroup = null), (renameInput = '')) }))}>
							<input type="text" maxlength={120} bind:value={renameInput} disabled={busy} aria-label="Rename group" />
							<button class="btn primary small" disabled={busy}>Save</button>
							<button type="button" class="btn ghost small" onclick={() => (renamingGroup = null)}>Cancel</button>
						</form>
					{:else}
						<div class="row" style="align-items:baseline;">
							<h3 style="margin:0;font-size:1rem;">{grp.name}</h3>
							<span class="muted small">{grp.items.length} {grp.items.length === 1 ? 'photo' : 'photos'}{grp.dateLabel ? ` · ${grp.dateLabel}` : ''}</span>
						</div>
						<div class="row">
							<button type="button" class="btn ghost small" onclick={() => copyShareLink(`group:${grp.name}`, { kind: 'photo-group', group: grp.name })}>{copiedKey === `group:${grp.name}` ? 'Copied!' : 'Share'}</button>
							{#if grp.canManage}<button type="button" class="btn ghost small" onclick={() => ((renamingGroup = grp.name), (renameInput = grp.name))}>Rename</button>{/if}
						</div>
					{/if}
				</div>
				<div class="p-grid">{#each grp.items as f (f.key)}{@render photoCard(f, true)}{/each}</div>
			</section>
		{/each}
		{#if grouped.ungrouped.length}
			{#if grouped.named.length}<div class="p-ghead"><h3 style="margin:0;font-size:1rem;">Ungrouped <span class="muted small">{grouped.ungrouped.length}</span></h3></div>{/if}
			<div class="p-grid">{#each grouped.ungrouped as f (f.key)}{@render photoCard(f, false)}{/each}</div>
		{/if}
	{/if}
</section>

<style>
	.p-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
	.p-ghead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding-top: 6px; border-top: 1px solid var(--line); }
	.p-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
	.p-card { position: relative; margin: 0; display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
	.p-card.selected { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
	.p-sel { position: absolute; top: 8px; left: 8px; z-index: 2; display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 6px; background: rgba(12, 12, 14, 0.78); border: 1px solid rgba(255, 255, 255, 0.25); cursor: pointer; }
	.p-web { position: absolute; top: 8px; right: 8px; z-index: 2; padding: 3px 8px; border-radius: 999px; font-size: 0.72rem; font-weight: 600; background: rgba(12, 12, 14, 0.78); color: #d4d4d8; border: 1px solid rgba(255, 255, 255, 0.22); cursor: pointer; }
	.p-web.active { background: rgba(197, 5, 12, 0.9); border-color: rgba(255, 255, 255, 0.35); color: #fff; }
	.p-thumb { display: block; aspect-ratio: 4 / 3; background: #0a0a0c; border-radius: 9px 9px 0 0; overflow: hidden; }
	.p-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.p-card figcaption { padding: 6px 6px 6px 12px; display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
	.p-meta { font-size: 0.8rem; color: var(--muted); min-width: 0; overflow-wrap: anywhere; }
	.p-card :global(.menu .icon-btn) { width: 30px; height: 30px; }
	.p-team { max-width: 118px; padding: 2px 6px; font-size: 0.74rem; border-radius: 6px; border: 1px solid var(--line); background: var(--bg); color: var(--fg); }
</style>
