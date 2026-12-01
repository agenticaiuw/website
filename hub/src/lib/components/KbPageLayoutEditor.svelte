<script lang="ts">
	import Field from './Field.svelte';
	import SignHint from './SignHint.svelte';
	import { move, parseDoc, slugPreview, type KbFieldNode, type KbPageNode, type KbStructureDocument } from '$lib/kb-doc';
	import { signedCommit } from '$lib/passkey-client';

	/**
	 * Compact page settings & block organizer shown inside the unified page editor (/handbook/[slug]?edit).
	 * Keeps common actions (title, section, audience, block order/move) clean and inline, while tucking
	 * URL slug, block field labels, and raw JSON under a collapsed Advanced disclosure.
	 */
	let {
		doc,
		pageId,
		base,
		hasPasskey,
		action,
		errors = [],
		draft = null,
		draftNote = ''
	}: {
		doc: KbStructureDocument;
		pageId: number;
		base: number;
		hasPasskey: boolean;
		action: string;
		errors?: string[];
		draft?: string | null;
		draftNote?: string;
	} = $props();

	const initial = () => ({ doc: structuredClone(parseDoc(draft) ?? doc), note: draftNote });
	let d = $state(initial().doc);
	let note = $state(initial().note);
	const json = $derived(JSON.stringify(d));
	const changed = $derived(json !== JSON.stringify(doc));
	const t = $derived(d.terminology);

	const where = $derived.by(() => {
		for (let si = 0; si < d.sections.length; si++) {
			const pi = d.sections[si].pages.findIndex((p) => p.id === pageId);
			if (pi >= 0) return { si, pi };
		}
		return null;
	});
	const pg = $derived(where ? d.sections[where.si].pages[where.pi] : null);
	const isTeam = $derived(pg?.teamId != null);
	const targets = $derived(
		d.sections.flatMap((s) => s.pages.filter((p) => p.id !== pageId && !p.removed && p.audience === 'members').map((p) => ({ page: p, section: s.name })))
	);
	const elsewhere = $derived(d.sections.flatMap((s) => s.pages.filter((p) => p.id !== pageId).flatMap((p) => p.blocks.map((b) => ({ page: p, block: b })))));

	function moveToSection(to: number) {
		if (!where || to === where.si) return;
		const [p] = d.sections[where.si].pages.splice(where.pi, 1);
		d.sections[to].pages.push(p);
	}

	function newSection() {
		const name = prompt(`Name the new ${t.sectionLabel.toLowerCase()}`)?.trim();
		if (!name) return;
		const existing = d.sections.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
		if (existing >= 0) return moveToSection(existing);
		d.sections.push({ name, description: '', pages: [] });
		moveToSection(d.sections.length - 1);
	}

	function sendBlock(bi: number, target: KbPageNode) {
		if (!pg) return;
		const [b] = pg.blocks.splice(bi, 1);
		target.blocks.push(b);
	}

	function takeBlock(key: string) {
		if (!pg) return;
		const from = elsewhere.find((x) => x.block.key === key);
		if (!from) return;
		from.page.blocks.splice(from.page.blocks.indexOf(from.block), 1);
		pg.blocks.push(from.block);
	}

	function reset() {
		d = structuredClone(doc);
		note = '';
	}
</script>

{#snippet fieldRows(fields: KbFieldNode[], depth: number)}
	<ul class="pl-fields" class:pl-nested={depth > 0}>
		{#each fields as f}
			<li>
				<div class="pl-field">
					<input class="pl-field-label" bind:value={f.label} maxlength={120} required aria-label="{t.fieldLabel} name for {f.k}" />
					<input class="pl-field-hint" bind:value={f.hint} maxlength={300} placeholder="Hint (optional)" aria-label="Hint for {f.label}" />
					<code class="pl-key" title="Stored as">{f.k}</code>
				</div>
				{#if f.fields?.length}{@render fieldRows(f.fields, depth + 1)}{/if}
			</li>
		{/each}
	</ul>
{/snippet}

{#if pg && where}
	<form method="post" {action} id="page-settings" class="pl" use:signedCommit={{ kind: 'structure', hasPasskey }}>
		<input type="hidden" name="json" value={json} />
		<input type="hidden" name="base" value={String(base)} />

		{#if changed}<header class="pl-head"><span class="pill pl-dirty">Unsaved changes</span></header>{/if}

		{#if errors.length}
			<div class="pl-errors" role="alert">
				<strong>Nothing was saved:</strong>
				<ul>{#each errors as e}<li>{e}</li>{/each}</ul>
			</div>
		{/if}

		<div class="pl-grid">
			<Field label="Title" hint={isTeam ? 'Renames this team across the Hub and website.' : undefined}>
				<input
					value={pg.title}
					oninput={(e) => {
						const next = e.currentTarget.value;
						if (isTeam && (!pg.slug || pg.slug === slugPreview(pg.title) || pg.slug.startsWith('team-'))) {
							pg.slug = slugPreview(next);
						}
						pg.title = next;
					}}
					maxlength={120}
					required
				/>
			</Field>
			<Field label={t.sectionLabel}>
				<div class="pl-sec-row">
					<select
						value={where.si}
						onchange={(e) => {
							const el = e.currentTarget;
							if (el.value === 'new') newSection();
							else moveToSection(Number(el.value));
							el.value = String(where?.si ?? 0);
						}}
					>
						{#each d.sections as s, i}<option value={i}>{s.name}</option>{/each}
						<option value="new">+ New {t.sectionLabel.toLowerCase()}…</option>
					</select>
					<button type="button" class="icon-btn" onclick={() => move(d.sections[where.si].pages, where.pi, -1)} disabled={where.pi === 0} title="Move earlier in section" aria-label="Move earlier in section">↑</button>
					<button type="button" class="icon-btn" onclick={() => move(d.sections[where.si].pages, where.pi, 1)} disabled={where.pi === d.sections[where.si].pages.length - 1} title="Move later in section" aria-label="Move later in section">↓</button>
				</div>
			</Field>
			<Field
				label="Who can read it"
				hint={pg.blocks.length ? 'Pages with website blocks stay readable by all members.' : isTeam ? 'Also sets who sees this team on the Teams page.' : undefined}
			>
				<select bind:value={pg.audience}>
					<option value="members">Every member</option>
					<option value="execs" disabled={pg.blocks.length > 0}>Execs only</option>
				</select>
			</Field>
		</div>

		{#if pg.blocks.length || (pg.audience === 'members' && elsewhere.length)}
			<div class="pl-sub">
				<span class="label">Website {t.blockLabel.toLowerCase()}s on this {t.pageLabel.toLowerCase()}</span>
				{#if pg.blocks.length}
					<ul class="pl-blocks">
						{#each pg.blocks as b, bi (b.key)}
							<li>
								<input class="pl-block-title" bind:value={b.title} maxlength={120} required aria-label="{t.blockLabel} name" />
								<div class="pl-tools">
									<button type="button" class="icon-btn" onclick={() => move(pg.blocks, bi, -1)} disabled={bi === 0} aria-label="Move {b.title} up">↑</button>
									<button type="button" class="icon-btn" onclick={() => move(pg.blocks, bi, 1)} disabled={bi === pg.blocks.length - 1} aria-label="Move {b.title} down">↓</button>
									<select
										value=""
										onchange={(e) => {
											const i = Number(e.currentTarget.value);
											if (e.currentTarget.value !== '' && targets[i]) sendBlock(bi, targets[i].page);
										}}
										aria-label="Move {b.title} to another {t.pageLabel.toLowerCase()}"
									>
										<option value="">Move to…</option>
										{#each targets as x, i}<option value={i}>{x.section} › {x.page.title}</option>{/each}
									</select>
								</div>
							</li>
						{/each}
					</ul>
				{/if}
				{#if pg.audience === 'members' && elsewhere.length}
					<select
						class="pl-take"
						value=""
						aria-label="Add a website block from another page"
						onchange={(e) => {
							const el = e.currentTarget;
							if (el.value) takeBlock(el.value);
							el.value = '';
						}}
					>
						<option value="">+ Bring a website block here…</option>
						{#each elsewhere as x}<option value={x.block.key}>{x.block.title} (from {x.page.title})</option>{/each}
					</select>
				{/if}
			</div>
		{/if}

		<details class="disclose pl-adv-box">
			<summary>Advanced (URL slug{pg.blocks.length ? ', field labels' : ''} &amp; JSON)</summary>
			<div class="stack pl-adv-body">
				<Field label="Page URL">
					<div class="pl-slug">
						<span>/handbook/</span>
						<input bind:value={pg.slug} maxlength={60} placeholder={slugPreview(pg.title)} aria-label="{t.pageLabel} link" />
					</div>
				</Field>
				{#each pg.blocks as b (b.key)}
					<div class="pl-adv-block">
						<div class="pl-layer">{b.title}</div>
						<Field label="Where it shows on the website">
							<input bind:value={b.where} maxlength={400} />
						</Field>
						{@render fieldRows(b.fields, 0)}
					</div>
				{/each}
				<p class="hint"><a href="/handbook/structure">Open raw JSON editor</a></p>
			</div>
		</details>

		<div class="pl-footer">
			<Field label="Change note (optional)"><input name="note" bind:value={note} maxlength={200} /></Field>
			<div class="pl-row">
				<button class="btn primary" disabled={!changed}>Save settings</button>
				{#if changed}<button type="button" class="btn ghost" onclick={reset}>Reset</button>{/if}
			</div>
			{#if changed}<SignHint />{/if}
		</div>
	</form>
{/if}

<style>
	.pl { display: grid; gap: 14px; }
	.pl-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
	.pl-dirty { background: var(--warn-surface, rgba(245, 158, 11, 0.14)); color: var(--warn, #f59e0b); }
	.pl-errors { padding: 10px 12px; border-radius: var(--radius-sm, 8px); border: 1px solid var(--danger-border); background: var(--danger-surface); color: var(--danger); }
	.pl-errors ul { margin: 6px 0 0; padding-left: 18px; }
	.pl-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
	.pl-sec-row { display: flex; align-items: center; gap: 4px; }
	.pl-sec-row select { flex: 1; min-width: 0; }
	.pl-sub { display: grid; gap: 8px; padding-top: 10px; border-top: 1px solid var(--line); }
	.pl-blocks { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
	.pl-blocks li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 6px 8px; border: 1px solid var(--line); border-radius: var(--radius-sm, 8px); background: var(--surface-2); }
	.pl-block-title { flex: 1 1 180px; font-weight: 600; background: transparent; border: 1px dashed transparent; padding: 3px 6px; }
	.pl-block-title:hover, .pl-block-title:focus { border-color: var(--line-strong); }
	.pl-tools { display: flex; align-items: center; gap: 2px; margin-left: auto; }
	.pl-tools select { font-size: 13px; padding: 3px 6px; max-width: 13rem; }
	.pl-take { max-width: 22rem; font-size: 13.5px; }
	.pl-adv-box { padding-top: 10px; border-top: 1px solid var(--line); }
	.pl-adv-body { margin-top: 10px; }
	.pl-slug { display: flex; align-items: center; font: 13px var(--mono); color: var(--faint); gap: 2px; }
	.pl-slug input { font: inherit; color: var(--ink); flex: 1; min-width: 0; }
	.pl-adv-block { display: grid; gap: 8px; padding-top: 8px; border-top: 1px solid var(--line); }
	.pl-layer { font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--faint); }
	.pl-fields { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
	.pl-nested { margin: 6px 0 0 14px; padding-left: 10px; border-left: 2px solid var(--line); }
	.pl-field { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) auto; gap: 6px; align-items: center; }
	.pl-field-label { font-weight: 600; padding: 3px 6px; }
	.pl-field-hint { font-size: 13px; color: var(--muted); padding: 3px 6px; }
	.pl-key { font: 11px var(--mono); color: var(--faint); }
	.pl-footer { display: grid; gap: 8px; padding-top: 10px; border-top: 1px solid var(--line); }
	.pl-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	@media (max-width: 640px) {
		/* The section picker takes the whole row on a phone, so a long section name isn't cut off. */
		.pl-sec-row { flex-wrap: wrap; }
		.pl-sec-row select { flex: 1 1 100%; }
		.pl-field { grid-template-columns: minmax(0, 1fr); }
		.pl-key { display: none; }
	}
</style>
