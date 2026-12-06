<script lang="ts">
	import type { Field, HubTeam } from '$lib/site';
	import type { Sources } from '$lib/knowledge-sources';
	import type { Live } from '$lib/live';
	import SiteFields from './SiteFields.svelte';
	import TokenText from './TokenText.svelte';

	type Data = Record<string, unknown>;
	type ListField = Extract<Field, { t: 'list' }>;
	type StringsField = Extract<Field, { t: 'strings' }>;

	/** The website editor's inputs for one set of fields. The siteForm action reads them back by `data-k`. */
	let { fields, data, teams, board = [], sources = {}, listSection = '', live = {} }: { fields: Field[]; sources?: Sources; data: Data; teams: HubTeam[]; listSection?: string; board?: { id: number; name: string }[]; live?: Live } = $props();

	/** Numbers the site fills in by itself, so they're shown, not typed. */
	const LIVE_STATS: Record<string, string> = {
		discord: 'Live from the Discord server',
		mailing: 'Live from the mailing list',
		team: 'Live from the Hub roster',
		majors: 'Live from member profiles'
	};
	const statKey = (item: Data) => String(item?.key ?? '').trim().toLowerCase();

	const rowsFor = (s: string, min = 2) => Math.min(14, Math.max(min, Math.ceil(s.length / 70) + s.split('\n').length - 1));
	/** "Head: …" and "Leads: …" for a hub team, as the site will show them. */
	const peopleLine = (t?: HubTeam) =>
		t
			? [`Head: ${t.heads.join(', ') || 'none yet'}`, `Leads: ${t.leads.map((l) => (l.title ? `${l.name} (${l.title})` : l.name)).join(', ') || 'none yet'}`].join(' · ')
			: '';
	const itemTitle = (f: ListField, item: Data, i: number) =>
		(item?.member ? board.find((b) => b.id === Number(item.member))?.name : '') || (item?.team ? teams.find((t) => t.id === Number(item.team))?.name : '') || (f.title && String(item?.[f.title] ?? '').trim()) || (i >= 0 ? `${f.item.charAt(0).toUpperCase() + f.item.slice(1)} ${i + 1}` : `New ${f.item}`);
</script>

{#snippet hint(text?: string)}{#if text}<span class="hint">{text}</span>{/if}{/snippet}

{#snippet tools(item: string)}
	<span class="site-item-tools">
		<button type="button" class="icon-btn" data-move="-1" aria-label="Move {item} up" title="Move up">↑</button>
		<button type="button" class="icon-btn" data-move="1" aria-label="Move {item} down" title="Move down">↓</button>
		<button type="button" class="icon-btn site-remove" data-remove aria-label="Remove {item}" title="Remove">×</button>
	</span>
{/snippet}

{#snippet listItem(f: ListField, item: Data, i: number, open: boolean)}
	<li class="site-item" class:inline-entry={listSection === 'stats' || listSection === 'reasons'} data-item id={listSection && i >= 0 ? listSection + '-item-' + i : undefined}>
		{#if listSection === 'stats' || listSection === 'reasons'}
			<div class="entry-form">
				{#if listSection === 'stats'}
					{@const key = statKey(item)}
					{@const liveNote = LIVE_STATS[key]}
					<label class="field"><span class="label">Label</span><input data-k="label" value={String(item.label ?? '')} required /></label>
					{#if liveNote}
						<div class="live-stat">
							<span class="live-num">{Number(live[`stat:${key}`] ?? item.n ?? 0).toLocaleString('en-US')}</span>
							<span class="live-note"><span class="live-dot" aria-hidden="true"></span>{liveNote} · updates automatically</span>
						</div>
						<input type="hidden" data-k="n" value={String(live[`stat:${key}`] ?? item.n ?? 0)} />
						<input type="checkbox" hidden data-k="approx" />
					{:else}
						<div class="number-row">
							<label class="field"><span class="label">Number</span><input type="number" min="0" step="1" data-k="n" value={String(item.n ?? '')} required /></label>
							<label class="check"><input type="checkbox" data-k="approx" checked={!!item.approx} /> Show as approximate (~)</label>
						</div>
					{/if}
					<input type="hidden" data-k="key" value={String(item.key ?? '')} />
					<input type="hidden" data-k="prose" value={String(item.prose ?? item.label ?? '')} />
				{:else}
					<SiteFields {sources} {live} fields={f.fields} data={item} {teams} {board} />
				{/if}
			</div>
		{:else}
		<details {open}>
			<summary><span class="site-item-title" data-item-title data-title-key={f.title ?? ''} data-fallback="New {f.item}">{itemTitle(f, item, i)}</span></summary>
			<div class="site-item-body"><SiteFields {sources} {live} fields={f.fields} data={item} {teams} {board} /></div>
		</details>
		{/if}
		{#if !(listSection === 'stats' && LIVE_STATS[statKey(item)])}{@render tools(f.item)}{/if}
	</li>
{/snippet}

{#snippet stringItem(f: StringsField, s: string)}
	<li class="site-string" data-item>
		<textarea data-k="" rows="1" value={s} aria-label={f.item} maxlength={400}></textarea>
		{@render tools(f.item)}
	</li>
{/snippet}

{#each fields as f}
	{@const value = data?.[f.k]}
	{#if f.k === 'links' && data.a === '{{social_channels}}' && Array.isArray(value) && !value.length}
		<div hidden data-list data-k="links"><ol data-items></ol></div>
	{:else if f.t === 'group'}
		<fieldset class="site-group" data-obj data-k={f.k}>
			<legend>{f.label}</legend>
			<SiteFields {sources} {live} fields={f.fields} data={(value as Data) ?? {}} {teams} {board} />
		</fieldset>
	{:else if f.t === 'list'}
		{@const items = (value as Data[]) ?? []}
		<div class="site-list" data-list data-k={f.k}>
			<div class="site-list-head">
				<span class="label">{f.label}</span>
				<span class="muted site-count" data-count>{items.length}</span>
			</div>
			{@render hint(f.hint)}
			<ol class="site-items" data-items>
				{#each items as item, i}{@render listItem(f, item, i, false)}{/each}
			</ol>
			<template data-tpl>{@render listItem(f, {}, -1, true)}</template>
			<button type="button" class="btn small site-add" data-add>+ Add {f.item}</button>
		</div>
	{:else if f.t === 'strings'}
		{@const items = (value as string[]) ?? []}
		<div class="site-list" data-list data-strings data-k={f.k}>
			<div class="site-list-head"><span class="label">{f.label}</span></div>
			{@render hint(f.hint)}
			<ol class="site-items" data-items>
				{#each items as s}{@render stringItem(f, s)}{/each}
			</ol>
			<template data-tpl>{@render stringItem(f, '')}</template>
			<button type="button" class="btn small site-add" data-add>+ Add {f.item}</button>
		</div>
	{:else if f.t === 'bool'}
		<label class="check site-check">
			<input type="checkbox" data-k={f.k} checked={!!value} />
			{f.label}
			{#if f.hint}<span class="hint">{' '}{f.hint}</span>{/if}
		</label>
	{:else if f.t === 'member'}
		<label class="field"><span class="label">{f.label}</span>
			<select data-k={f.k}><option value="">Choose a board member</option>
				{#each board as b}<option value={b.id} selected={b.id === Number(value)}>{b.name}</option>{/each}
			</select>{@render hint(f.hint)}
		</label>
	{:else if f.t === 'team'}
		{@const chosen = teams.find((t) => t.id === Number(value))}
		<label class="field">
			<span class="label">{f.label}</span>
			<select data-k={f.k} data-team-select>
				<option value="" selected={!chosen}>Choose a team</option>
				{#each teams as t}<option value={String(t.id)} selected={t === chosen} data-people={peopleLine(t)}>{t.name}</option>{/each}
			</select>
			<span class="hint site-team-people" data-team-people>{peopleLine(chosen)}</span>
			{@render hint(f.hint)}
		</label>
	{:else if f.t === 'number'}
		<label class="field">
			<span class="label">{f.label}</span>
			<input type="number" step="any" data-k={f.k} value={String(value ?? '')} />
			{@render hint(f.hint)}
		</label>
	{:else if f.t === 'long' || f.t === 'rich'}
		<TokenText k={f.k} value={String(value ?? '')} label={f.label} hint={f.hint} optional={f.optional} multiline={true} format={f.format ?? (f.t === 'rich' ? 'bold' : null)} {live} />
	{:else if f.t === 'text' || (f.t === 'url' && /\{\{/.test(String(value ?? '')))}
		<TokenText k={f.k} value={String(value ?? '')} label={f.label} hint={f.hint} optional={f.optional} format={f.format ?? null} {live} />
	{:else}
		<label class="field">
			<span class="label">{f.label}{#if f.optional}<span class="muted">{' (optional)'}</span>{/if}</span>
			<input type={f.t === 'date' ? 'date' : 'text'} data-k={f.k} value={String(value ?? '')} inputmode={f.t === 'url' ? 'url' : undefined} />
			{@render hint(f.hint)}
		</label>
	{/if}
{/each}

<style>
	.inline-entry > :global(.site-item-tools) {position: static; margin: 0 1rem .75rem}
	.entry-form {padding: 1rem; display: grid; gap: .75rem; min-width: 0}
	.number-row {display:flex; align-items:center; gap:1rem; flex-wrap:wrap}
	.entry-form summary {cursor:pointer}
	.live-stat {display:flex; align-items:baseline; gap:.75rem; flex-wrap:wrap}
	.live-num {font: 700 28px/1.2 var(--display); font-variant-numeric: tabular-nums}
	.live-note {display:inline-flex; align-items:center; gap:.4rem; font-size:13px; color:var(--muted)}
	.live-dot {width:7px; height:7px; border-radius:50%; background:var(--good)}
</style>
