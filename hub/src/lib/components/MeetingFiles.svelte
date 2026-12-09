<script lang="ts">
	import { backdropClose, fileLimit, libraryFilters, opensDialog, personSelect, tabs } from '$lib/actions.js';
	import { canWrite, FILE_TYPES, type Attachment, type Content } from '$lib/meetings';
	import { fileKind } from '$lib/ui';
	import type { MeetingRow, Viewer } from '$lib/types';
	import Field from './Field.svelte';
	import Markdown from './Markdown.svelte';

	let { m, viewer, content, zone }: { m: MeetingRow; viewer: Viewer; content: Content; zone: string } = $props();
	const canUpload = $derived(canWrite(viewer, viewer.id));
	const authors = $derived([...new Map(content.files.map((f) => [f.author_id === null ? 'unknown' : String(f.author_id), f.author_name ?? 'Unknown'])).entries()].sort((a, b) => a[1].localeCompare(b[1])));
	const kinds = $derived([...new Set(content.files.map((f) => (f.url ? 'Link' : fileKind(f.original_name))))].sort());
	const writable = (f: Attachment) => canWrite(viewer, f.author_id);
	const icon = (k: string) => k === 'Link' ? '↗' : k === 'Image' ? '▧' : k === 'Audio' ? '♫' : k === 'PowerPoint' ? 'P' : k === 'Word document' ? 'W' : k === 'Excel spreadsheet' ? 'X' : k === 'PDF' ? 'PDF' : '≡';
	const when = $derived(new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }));
</script>

<section id="files" class="card meeting-library" aria-labelledby="library-title">
	<div class="agenda-heading library-heading">
		<h2 id="library-title" class="section-title">Files</h2>
		{#if canUpload}<button type="button" class="btn small" aria-haspopup="dialog" aria-controls="add-library-file" use:opensDialog={'add-library-file'}>+ Add file or link</button>{/if}
	</div>
	{#each content.agenda.filter((item) => item.removed && item.body) as item (item.id)}
		<div class="card"><strong>{item.title}</strong><Markdown text={item.body ?? ''} /></div>
	{/each}
	{#if content.files.length}
		<div class="library-filters" use:libraryFilters>
			<label>Added by <select data-library-author-filter data-person use:personSelect><option value="">Everyone</option>{#each authors as [value, name]}<option {value}>{name}</option>{/each}</select></label>
			<label>Type <select data-library-type-filter><option value="">All types</option>{#each kinds as k}<option value={k}>{k}</option>{/each}</select></label>
		</div>
		<ul class="att-list library-list">
			{#each content.files as file (file.id)}
				{@const path = `/meetings/${m.id}/files/${file.id}`}
				{@const kind = file.url ? 'Link' : fileKind(file.original_name)}
				<li class="library-file" data-library-item data-library-type={kind} data-library-author={file.author_id === null ? 'unknown' : String(file.author_id)}>
					<span class="library-icon" aria-hidden="true">{icon(kind)}</span>
					<div class="library-file-info">
						<a href={file.url ?? path} target={file.url ? '_blank' : undefined} rel={file.url ? 'noopener noreferrer' : undefined} data-sveltekit-reload>{file.name}</a>
						{#if file.author_name}<span class="hint">Added by {#if file.author_id}<a href="/people/{file.author_id}">{file.author_name}</a>{:else}{file.author_name}{/if}</span>{/if}
						{#if file.created_at}<span class="hint"><time datetime={file.created_at}>{when.format(new Date(file.created_at))}</time></span>{/if}
					</div>
					{#if file.media_type.startsWith('audio/')}<audio controls preload="none" src="{path}?play=1"></audio>{/if}
					{#if writable(file)}
						<form method="post" action="/meetings/{m.id}?/{file.url ? 'removeLink' : 'removeFile'}" class="inline" data-confirm="Remove {file.name}?">
							<input type="hidden" name={file.url ? 'link' : 'file'} value={file.id} />
							<button class="icon-btn remove-cross" aria-label="Remove {file.name}" title="Remove {file.name}">×</button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
		<p class="hint" data-library-no-results hidden>No items match these filters.</p>
	{:else}
		<p class="hint">No files yet.</p>
	{/if}
	{#if canUpload}
		<dialog id="add-library-file" class="members-dialog" aria-labelledby="add-library-file-title" use:backdropClose>
			<div class="members-dialog-content stack">
				<header><h2 id="add-library-file-title">Add file or link</h2><form method="dialog"><button type="submit" class="icon-btn" aria-label="Close">×</button></form></header>
				<div data-library-tabs use:tabs>
					<div class="seg library-add-tabs" role="tablist">
						<button type="button" role="tab" id="library-file-tab" aria-controls="library-file-panel" aria-selected="true" tabindex={0}>Add file</button>
						<button type="button" role="tab" id="library-link-tab" aria-controls="library-link-panel" aria-selected="false" tabindex={-1}>Add link</button>
					</div>
					<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
					<form id="library-file-panel" role="tabpanel" aria-labelledby="library-file-tab" class="stack" method="post" enctype="multipart/form-data" action="/meetings/{m.id}/files">
						<Field label="Name"><input name="name" required maxlength={200} /></Field>
						<Field label="File" hint="Up to 32 MiB."><input type="file" name="file" required accept={FILE_TYPES} use:fileLimit={32 * 1024 * 1024} /></Field>
						<div><button class="btn small primary">Save</button></div>
					</form>
					<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
					<form id="library-link-panel" role="tabpanel" aria-labelledby="library-link-tab" hidden class="stack" method="post" action="/meetings/{m.id}?/addLink">
						<Field label="Name"><input name="name" required maxlength={200} /></Field>
						<Field label="Link"><input type="url" name="url" required maxlength={2048} placeholder="https://…" /></Field>
						<div><button class="btn small primary">Save</button></div>
					</form>
				</div>
			</div>
		</dialog>
	{/if}
</section>
