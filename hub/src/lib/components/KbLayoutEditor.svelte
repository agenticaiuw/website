<script lang="ts">
	import Field from './Field.svelte';
	import { move, parseDoc, slugPreview, type KbFieldNode, type KbPageNode, type KbStructureDocument } from '$lib/site';

	let { doc, base, pageId = null, action = '?/layout', errors = [], draft = null, draftNote = '' }: {
		doc: KbStructureDocument; base: number; pageId?: number | null; action?: string; errors?: string[]; draft?: string | null; draftNote?: string;
	} = $props();

	const init = () => ({ doc: structuredClone(parseDoc(draft) ?? doc), note: draftNote });
	let d = $state(init().doc);
	let note = $state(init().note);
	const json = $derived(JSON.stringify(d));
	const changed = $derived(json !== JSON.stringify(doc));
	const t = $derived(d.terminology);
	const isTeam = (p: KbPageNode) => p.teamId != null;

	const where = $derived.by(() => {
		if (pageId == null) return null;
		for (let si = 0; si < d.sections.length; si++) {
			const pi = d.sections[si].pages.findIndex((p) => p.id === pageId);
			if (pi >= 0) return { si, pi };
		}
		return null;
	});
	const pg = $derived(where ? d.sections[where.si].pages[where.pi] : null);
	const targets = $derived(pageId == null ? [] : d.sections.flatMap((s) => s.pages.filter((p) => p.id !== pageId && !p.removed && p.audience === 'members').map((p) => ({ page: p, section: s.name }))));
	const elsewhere = $derived(pageId == null ? [] : d.sections.flatMap((s) => s.pages.filter((p) => p.id !== pageId).flatMap((p) => p.blocks.map((b) => ({ page: p, block: b })))));

	function renamePage(p: KbPageNode, next: string) {
		if (isTeam(p) && (!p.slug || p.slug === slugPreview(p.title) || p.slug.startsWith('team-'))) p.slug = slugPreview(next);
		p.title = next;
	}
	function moveToSection(si: number, pi: number, to: number) {
		if (to === si) return;
		d.sections[to].pages.push(d.sections[si].pages.splice(pi, 1)[0]);
	}
	function newSectionForPage() {
		if (!where) return;
		const name = prompt(`Name the new ${t.sectionLabel.toLowerCase()}`)?.trim();
		if (!name) return;
		const existing = d.sections.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
		if (existing >= 0) return moveToSection(where.si, where.pi, existing);
		d.sections.push({ name, description: '', pages: [] });
		moveToSection(where.si, where.pi, d.sections.length - 1);
	}
	function addSection() {
		const baseName = `New ${t.sectionLabel.toLowerCase()}`;
		let name = baseName;
		for (let n = 2; d.sections.some((s) => s.name.toLowerCase() === name.toLowerCase()); n++) name = `${baseName} ${n}`;
		d.sections.push({ name, description: '', pages: [] });
	}
	const reset = () => { d = structuredClone(doc); note = ''; };

	const TERMS: [keyof KbStructureDocument['terminology'], string, string][] = [
		['hubLabel', 'Hub', 'Knowledge base'], ['sectionLabel', 'Groups', 'Section'], ['pageLabel', 'Documents', 'Page'],
		['blockLabel', 'Website cards', 'Block'], ['fieldLabel', 'Inputs', 'Field']
	];
</script>

{#snippet fieldRows(fields: KbFieldNode[], depth: number)}
	<ul class="pl-fields" class:pl-nested={depth > 0}>
		{#each fields as f}
			<li>
				<div class="pl-field">
					<input class="b" bind:value={f.label} maxlength={120} required aria-label="{t.fieldLabel} name for {f.k}" />
					<input class="muted" bind:value={f.hint} maxlength={300} placeholder="Hint" aria-label="Hint for {f.label}" />
					<code class="hint">{f.k}</code>
				</div>
				{#if f.fields?.length}{@render fieldRows(f.fields, depth + 1)}{/if}
			</li>
		{/each}
	</ul>
{/snippet}

{#if pageId != null}
	{#if pg && where}
		<form method="post" {action} id="page-settings" class="pl">
			<input type="hidden" name="json" value={json} />
			<input type="hidden" name="base" value={String(base)} />
			{#if errors.length}<div class="pl-errors" role="alert"><ul>{#each errors as e}<li>{e}</li>{/each}</ul></div>{/if}
			<div class="pl-grid">
				<Field label="Title"><input value={pg.title} oninput={(e) => renamePage(pg, e.currentTarget.value)} maxlength={120} required /></Field>
				<Field label={t.sectionLabel}>
					<div class="row">
						<select value={where.si} onchange={(e) => { const v = e.currentTarget.value; v === 'new' ? newSectionForPage() : moveToSection(where.si, where.pi, Number(v)); e.currentTarget.value = String(where?.si ?? 0); }}>
							{#each d.sections as s, i}<option value={i}>{s.name}</option>{/each}
							<option value="new">+ New {t.sectionLabel.toLowerCase()}…</option>
						</select>
						<button type="button" class="icon-btn" onclick={() => move(d.sections[where.si].pages, where.pi, -1)} disabled={where.pi === 0} aria-label="Move up">↑</button>
						<button type="button" class="icon-btn" onclick={() => move(d.sections[where.si].pages, where.pi, 1)} disabled={where.pi === d.sections[where.si].pages.length - 1} aria-label="Move down">↓</button>
					</div>
				</Field>
				<Field label="Access">
					<select bind:value={pg.audience}>
						<option value="members">Every member</option>
						<option value="execs" disabled={pg.blocks.length > 0}>Execs only</option>
					</select>
				</Field>
			</div>
			{#if pg.blocks.length || (pg.audience === 'members' && elsewhere.length)}
				<div class="pl-sub">
					<span class="label">Website {t.blockLabel.toLowerCase()}s</span>
					{#if pg.blocks.length}
						<ul class="lay-list">
							{#each pg.blocks as b, bi (b.key)}
								<li>
									<input class="inline-in" bind:value={b.title} maxlength={120} required />
									<div class="tools">
										<button type="button" class="icon-btn" onclick={() => move(pg.blocks, bi, -1)} disabled={bi === 0}>↑</button>
										<button type="button" class="icon-btn" onclick={() => move(pg.blocks, bi, 1)} disabled={bi === pg.blocks.length - 1}>↓</button>
										<select value="" onchange={(e) => { const i = Number(e.currentTarget.value); if (e.currentTarget.value !== '' && targets[i]) targets[i].page.blocks.push(pg.blocks.splice(bi, 1)[0]); }}>
											<option value="">Move to…</option>
											{#each targets as x, i}<option value={i}>{x.section} › {x.page.title}</option>{/each}
										</select>
									</div>
								</li>
							{/each}
						</ul>
					{/if}
					{#if pg.audience === 'members' && elsewhere.length}
						<select value="" onchange={(e) => { const from = elsewhere.find((x) => x.block.key === e.currentTarget.value); if (from) { from.page.blocks.splice(from.page.blocks.indexOf(from.block), 1); pg.blocks.push(from.block); } e.currentTarget.value = ''; }}>
							<option value="">+ Bring a website block here…</option>
							{#each elsewhere as x}<option value={x.block.key}>{x.block.title} (from {x.page.title})</option>{/each}
						</select>
					{/if}
				</div>
			{/if}
			<details class="disclose pl-sub">
				<summary>Advanced (URL slug{pg.blocks.length ? ', field labels' : ''} &amp; JSON)</summary>
				<div class="stack" style="margin-top:10px">
					<Field label="Page URL"><div class="row"><span class="hint">/handbook/</span><input bind:value={pg.slug} maxlength={60} placeholder={slugPreview(pg.title)} /></div></Field>
					{#each pg.blocks as b (b.key)}
						<div class="pl-sub"><strong class="hint">{b.title}</strong><Field label="Website location"><input bind:value={b.where} maxlength={400} /></Field>{@render fieldRows(b.fields, 0)}</div>
					{/each}
					<p class="hint"><a href="/handbook/structure">Raw JSON editor</a></p>
				</div>
			</details>
			<div class="pl-sub">
				<Field label="Change note"><input name="note" bind:value={note} maxlength={200} /></Field>
				<div class="row"><button class="btn primary" disabled={!changed}>Save settings</button>{#if changed}<button type="button" class="btn ghost" onclick={reset}>Reset</button>{/if}</div>
			</div>
		</form>
	{/if}
{:else}
	<form method="post" {action} class="kb-layout">
		<input type="hidden" name="json" value={json} />
		<input type="hidden" name="base" value={String(base)} />
		{#if errors.length}<div class="card pl-errors" role="alert"><ul>{#each errors as e}<li>{e}</li>{/each}</ul></div>{/if}
		{#each d.sections as sec, si}
			<section class="card lay-sec">
				<div class="row">
					<input class="sec-name" bind:value={sec.name} maxlength={60} required aria-label="{t.sectionLabel} name" />
					<div class="tools">
						<button type="button" class="icon-btn" onclick={() => move(d.sections, si, -1)} disabled={si === 0}>↑</button>
						<button type="button" class="icon-btn" onclick={() => move(d.sections, si, 1)} disabled={si === d.sections.length - 1}>↓</button>
						<button type="button" class="icon-btn remove" onclick={() => d.sections.splice(si, 1)} disabled={sec.pages.length > 0}>×</button>
					</div>
				</div>
				{#if sec.description}<input class="muted" bind:value={sec.description} maxlength={300} placeholder="Description" />{/if}
				<ul class="lay-list">
					{#each sec.pages as p, pi}
						<li class:lay-removed={p.removed}>
							<input class="inline-in" value={p.title} oninput={(e) => renamePage(p, e.currentTarget.value)} maxlength={120} required disabled={p.removed} />
							<div class="tools">
								{#if isTeam(p)}<span class="pill">Team</span>{/if}
								{#if p.blocks.length}<span class="pill">Website</span>{/if}
								{#if !p.id}<span class="pill">New</span>{/if}
								{#if !p.blocks.length}<select bind:value={p.audience} disabled={p.removed}><option value="members">Members</option><option value="execs">Execs</option></select>{/if}
								<select value={si} onchange={(e) => { moveToSection(si, pi, Number(e.currentTarget.value)); e.currentTarget.value = String(si); }} disabled={p.removed}>
									{#each d.sections as s, i}<option value={i}>{s.name || '(unnamed)'}</option>{/each}
								</select>
								<button type="button" class="icon-btn" onclick={() => move(sec.pages, pi, -1)} disabled={pi === 0}>↑</button>
								<button type="button" class="icon-btn" onclick={() => move(sec.pages, pi, 1)} disabled={pi === sec.pages.length - 1}>↓</button>
								{#if !p.id}<button type="button" class="icon-btn remove" onclick={() => sec.pages.splice(pi, 1)}>×</button>
								{:else if p.removed}<button type="button" class="btn small" onclick={() => (p.removed = false)}>Undo</button>
								{:else}<button type="button" class="icon-btn remove" onclick={() => (p.removed = true)} disabled={isTeam(p) || p.blocks.length > 0}>×</button>{/if}
							</div>
						</li>
					{/each}
				</ul>
				<div><button type="button" class="btn small ghost" onclick={() => sec.pages.push({ slug: '', title: `New ${t.pageLabel.toLowerCase()}`, audience: 'members', blocks: [] })}>+ Add {t.pageLabel.toLowerCase()}</button></div>
			</section>
		{/each}
		<div><button type="button" class="btn small" onclick={addSection}>+ Add {t.sectionLabel.toLowerCase()}</button></div>
		<details class="card disclose">
			<summary>Advanced (labels &amp; JSON)</summary>
			<div class="stack" style="margin-top:10px">
				<div class="pl-grid">{#each TERMS as [key, label, fallback]}<Field {label}><input bind:value={d.terminology[key]} maxlength={40} placeholder={fallback} required /></Field>{/each}</div>
				<p class="hint"><a href="/handbook/structure">Raw JSON editor</a></p>
			</div>
		</details>
		<div class="card row" class:sticky={changed}>
			<input style="flex:1 1 200px;min-width:0" name="note" bind:value={note} maxlength={200} placeholder="Change note" />
			<button class="btn primary" disabled={!changed}>Save</button>
			{#if changed}<button type="button" class="btn ghost" onclick={reset}>Undo</button>{/if}
			<a class="btn ghost" href="/handbook" onclick={(e) => { if (changed && !confirm('Discard changes?')) e.preventDefault(); }}>Cancel</a>
		</div>
	</form>
{/if}

<style>
	.pl, .kb-layout { display: grid; gap: 12px; }
	.kb-layout { max-width: 48rem; margin-bottom: 24px; }
	.pl-errors { padding: 10px 12px; border-radius: 8px; border: 1px solid var(--danger-border); background: var(--danger-surface); color: var(--danger); }
	.pl-errors ul { margin: 0; padding-left: 18px; }
	.pl-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
	.pl-sub { display: grid; gap: 8px; padding-top: 10px; border-top: 1px solid var(--line); }
	.lay-sec { display: grid; gap: 8px; }
	.row, .tools { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
	.tools { margin-left: auto; gap: 3px; }
	.tools select { font-size: 12.5px; padding: 3px 6px; max-width: 11rem; }
	.sec-name { flex: 1 1 200px; font: 700 18px/1.2 var(--display, var(--sans)); background: transparent; border: 1px dashed transparent; padding: 3px 6px; margin-left: -6px; }
	.inline-in { flex: 1 1 180px; min-width: 0; font-weight: 600; background: transparent; border: 1px dashed transparent; padding: 3px 6px; }
	.sec-name:focus, .inline-in:focus { border-color: var(--line-strong); }
	.lay-list, .pl-fields { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
	.lay-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface-2); }
	.lay-removed { opacity: .5; }
	.lay-removed .inline-in { text-decoration: line-through; }
	.pl-nested { margin: 6px 0 0 14px; padding-left: 10px; border-left: 2px solid var(--line); }
	.pl-field { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.2fr) auto; gap: 6px; align-items: center; }
	.b { font-weight: 600; }
	.sticky { position: sticky; bottom: 12px; box-shadow: var(--shadow); z-index: 2; }
	@media (max-width: 640px) { .pl-field { grid-template-columns: minmax(0,1fr); } }
</style>
