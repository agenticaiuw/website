<script lang="ts">
	import Field from './Field.svelte';
	import SignHint from './SignHint.svelte';
	import { move, parseDoc, slugPreview, type KbPageNode, type KbStructureDocument } from '$lib/kb-doc';
	import { signedCommit } from '$lib/passkey-client';

	/**
	 * Clean inline organizer for /handbook?layout: reorder/rename sections & pages, move pages
	 * between sections, add/remove pages, and save as a single structure commit.
	 */
	let {
		doc,
		base,
		hasPasskey,
		errors = [],
		draft = null,
		draftNote = ''
	}: { doc: KbStructureDocument; base: number; hasPasskey: boolean; errors?: string[]; draft?: string | null; draftNote?: string } = $props();

	const initial = () => ({ doc: structuredClone(parseDoc(draft) ?? doc), note: draftNote });
	let d = $state(initial().doc);
	let note = $state(initial().note);
	const json = $derived(JSON.stringify(d));
	const t = $derived(d.terminology);
	const changed = $derived(json !== JSON.stringify(doc));

	const isTeam = (p: KbPageNode) => p.teamId != null;
	const live = (pages: KbPageNode[]) => pages.filter((p) => !p.removed);

	function renamePage(pg: KbPageNode, next: string) {
		if (isTeam(pg) && (!pg.slug || pg.slug === slugPreview(pg.title) || pg.slug.startsWith('team-'))) {
			pg.slug = slugPreview(next);
		}
		pg.title = next;
	}

	function moveToSection(si: number, pi: number, to: number) {
		if (to === si) return;
		const [p] = d.sections[si].pages.splice(pi, 1);
		d.sections[to].pages.push(p);
	}

	function addPage(si: number) {
		d.sections[si].pages.push({ slug: '', title: `New ${t.pageLabel.toLowerCase()}`, audience: 'members', blocks: [] });
	}

	function addSection() {
		const baseName = `New ${t.sectionLabel.toLowerCase()}`;
		let name = baseName;
		for (let n = 2; d.sections.some((s) => s.name.toLowerCase() === name.toLowerCase()); n++) name = `${baseName} ${n}`;
		d.sections.push({ name, description: '', pages: [] });
	}

	function reset() {
		d = structuredClone(doc);
		note = '';
	}

	const TERMS: [keyof KbStructureDocument['terminology'], string, string][] = [
		['hubLabel', 'The whole thing', 'Knowledge base'],
		['sectionLabel', 'Groups', 'Section'],
		['pageLabel', 'Documents', 'Page'],
		['blockLabel', 'Website cards', 'Block'],
		['fieldLabel', 'Inputs', 'Field']
	];
</script>

<form method="post" action="?/layout" class="kb-layout" use:signedCommit={{ kind: 'structure', hasPasskey }}>
	<input type="hidden" name="json" value={json} />
	<input type="hidden" name="base" value={String(base)} />

	{#if errors.length}
		<div class="card lay-errors" role="alert">
			<strong>Nothing was saved:</strong>
			<ul>{#each errors as e}<li>{e}</li>{/each}</ul>
		</div>
	{/if}

	{#each d.sections as sec, si}
		{@const pages = live(sec.pages)}
		<section class="card lay-sec" aria-label="{t.sectionLabel} {sec.name}">
			<div class="lay-row">
				<input
					class="lay-sec-name"
					bind:value={sec.name}
					maxlength={60}
					required
					aria-label="{t.sectionLabel} name"
				/>
				<div class="lay-tools">
					<button type="button" class="icon-btn" onclick={() => move(d.sections, si, -1)} disabled={si === 0} aria-label="Move {sec.name} up">↑</button>
					<button type="button" class="icon-btn" onclick={() => move(d.sections, si, 1)} disabled={si === d.sections.length - 1} aria-label="Move {sec.name} down">↓</button>
					<button
						type="button"
						class="icon-btn remove"
						onclick={() => d.sections.splice(si, 1)}
						disabled={sec.pages.length > 0}
						title={sec.pages.length ? `Move or remove its ${t.pageLabel.toLowerCase()}s first` : `Delete this ${t.sectionLabel.toLowerCase()}`}
						aria-label="Delete {sec.name}">×</button
					>
				</div>
			</div>
			{#if sec.description}
				<input class="lay-sec-desc" bind:value={sec.description} maxlength={300} placeholder="Short description (optional)" aria-label="{t.sectionLabel} description" />
			{/if}

			<ul class="lay-pages">
				{#each sec.pages as pg, pi}
					<li class:lay-removed={pg.removed}>
						<input
							class="lay-page-title"
							value={pg.title}
							oninput={(e) => renamePage(pg, e.currentTarget.value)}
							maxlength={120}
							required
							disabled={pg.removed}
							aria-label="{t.pageLabel} title"
						/>
						<div class="lay-page-meta">
							{#if isTeam(pg)}<span class="pill">Team</span>{/if}
							{#if pg.blocks.length}<span class="pill" title={pg.blocks.map((b) => b.title).join(', ')}>Website</span>{/if}
							{#if !pg.id}<span class="pill lay-new">New</span>{/if}
							{#if !pg.blocks.length}
								<select bind:value={pg.audience} disabled={pg.removed} aria-label="Who can read {pg.title}">
									<option value="members">Members</option>
									<option value="execs">Execs</option>
								</select>
							{/if}
							<select
								value={si}
								onchange={(e) => {
									const el = e.currentTarget;
									moveToSection(si, pi, Number(el.value));
									el.value = String(si);
								}}
								disabled={pg.removed}
								aria-label="{t.sectionLabel} for {pg.title}"
							>
								{#each d.sections as s, i}<option value={i}>{s.name || '(unnamed)'}</option>{/each}
							</select>
							<button type="button" class="icon-btn" onclick={() => move(sec.pages, pi, -1)} disabled={pi === 0} aria-label="Move {pg.title} up">↑</button>
							<button type="button" class="icon-btn" onclick={() => move(sec.pages, pi, 1)} disabled={pi === sec.pages.length - 1} aria-label="Move {pg.title} down">↓</button>
							{#if !pg.id}
								<button type="button" class="icon-btn remove" onclick={() => sec.pages.splice(pi, 1)} aria-label="Discard {pg.title}">×</button>
							{:else if pg.removed}
								<button type="button" class="btn small" onclick={() => (pg.removed = false)}>Undo</button>
							{:else}
								<button
									type="button"
									class="icon-btn remove"
									onclick={() => (pg.removed = true)}
									disabled={isTeam(pg) || pg.blocks.length > 0}
									title={isTeam(pg) ? 'Team pages stay with their team' : pg.blocks.length ? `Move its website blocks to another ${t.pageLabel.toLowerCase()} first` : `Remove this ${t.pageLabel.toLowerCase()}`}
									aria-label="Remove {pg.title}">×</button
								>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			{#if !pages.length}<p class="hint">No {t.pageLabel.toLowerCase()}s here yet.</p>{/if}
			<div><button type="button" class="btn small ghost" onclick={() => addPage(si)}>+ Add {t.pageLabel.toLowerCase()}</button></div>
		</section>
	{/each}

	<div class="lay-row">
		<button type="button" class="btn small" onclick={addSection}>+ Add {t.sectionLabel.toLowerCase()}</button>
	</div>

	<details class="card disclose lay-adv-box">
		<summary>Advanced (rename labels &amp; JSON editor)</summary>
		<div class="stack lay-adv-body">
			<div class="lay-terms-grid">
				{#each TERMS as [key, label, fallback]}
					<Field {label}><input bind:value={d.terminology[key]} maxlength={40} placeholder={fallback} required /></Field>
				{/each}
			</div>
			<p class="hint"><a href="/handbook/structure">Open raw JSON editor</a></p>
		</div>
	</details>

	<div class="card lay-bar" class:lay-bar-sticky={changed}>
		<input class="lay-note" name="note" bind:value={note} maxlength={200} placeholder="Optional change note" aria-label="Change note" />
		<button class="btn primary" disabled={!changed}>Save</button>
		{#if changed}<button type="button" class="btn ghost" onclick={reset}>Undo</button>{/if}
		<a class="btn ghost" href="/handbook" onclick={(e) => { if (changed && !confirm('Discard unsaved layout changes?')) e.preventDefault(); }}>Cancel</a>
	</div>
	{#if changed}<SignHint />{/if}
</form>

<style>
	.kb-layout { display: grid; gap: 14px; max-width: 48rem; margin-bottom: 24px; }
	.lay-errors { border-color: var(--danger-border); background: var(--danger-surface); color: var(--danger); }
	.lay-errors ul { margin: 6px 0 0; padding-left: 18px; }
	.lay-sec { display: grid; gap: 8px; }
	.lay-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.lay-tools { display: flex; gap: 2px; margin-left: auto; }
	.lay-sec-name { flex: 1 1 220px; font: 700 18px/1.2 var(--display, var(--sans)); background: transparent; border: 1px dashed transparent; padding: 3px 6px; margin-left: -7px; }
	.lay-sec-name:hover, .lay-sec-name:focus { border-color: var(--line-strong); }
	.lay-sec-name[readonly] { border-color: transparent; cursor: default; }
	.lay-sec-desc { font-size: 13.5px; color: var(--muted); background: transparent; border: 1px dashed var(--line); padding: 4px 6px; }
	.lay-pages { list-style: none; margin: 2px 0 0; padding: 0; display: grid; gap: 5px; }
	.lay-pages li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px; padding: 6px 8px; border: 1px solid var(--line); border-radius: var(--radius-sm, 8px); background: var(--surface-2); }
	.lay-page-title { flex: 1 1 200px; min-width: 0; font-weight: 600; background: transparent; border: 1px dashed transparent; padding: 3px 6px; }
	.lay-page-title:hover, .lay-page-title:focus { border-color: var(--line-strong); }
	.lay-page-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
	.lay-page-meta select { font-size: 12.5px; padding: 3px 6px; max-width: 11rem; }
	.lay-new { background: var(--good-surface); color: var(--good); }
	.lay-removed { opacity: 0.5; }
	.lay-removed .lay-page-title { text-decoration: line-through; }
	.lay-adv-body { margin-top: 10px; }
	.lay-terms-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; }
	.lay-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 10px 14px; }
	.lay-bar-sticky { position: sticky; bottom: 12px; box-shadow: var(--shadow); z-index: 2; }
	.lay-note { flex: 1 1 200px; min-width: 0; }
	@media (max-width: 640px) {
		.lay-page-meta select { max-width: 100%; }
	}
</style>
