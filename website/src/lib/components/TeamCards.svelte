<script lang="ts">
	import { onMount } from 'svelte';
	import Badge from './Badge.svelte';
	import PhotoLightbox from './PhotoLightbox.svelte';
	import TeamGrid from './TeamGrid.svelte';
	import { site } from '$lib/site';
	const { work } = site();
	const teams = work.subteams.items;
	const linkedinOf = (name: string) => work.subteams.linkedinByName?.[name] ?? '';

	/* Every team is listed; the one picked shows in full beside the list.
	   Without JavaScript every team shows, one after another. */
	let active = $state(0);
	let tabs: HTMLButtonElement[] = $state([]);
	let brokenPhotos = $state<Record<string, boolean>>({});
	const visiblePhotos = (photos: string[]) => photos.filter((src) => !brokenPhotos[src]);
	let lightboxPhotos = $state<string[]>([]);
	let lightboxIndex = $state<number | null>(null);
	const openLightbox = (photos: string[], idx: number) => {
		lightboxPhotos = photos;
		lightboxIndex = idx;
	};
	const pick = (i: number, focus = false, syncHash = true) => {
		active = (i + teams.length) % teams.length;
		if (syncHash && typeof window !== 'undefined') {
			const next = `#${teams[active].k}`;
			if (location.hash !== next) history.replaceState(null, '', next);
		}
		if (focus) tabs[active]?.focus();
	};
	const onKey = (e: KeyboardEvent, i: number) => {
		const keys: Record<string, number> = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: teams.length - 1 };
		if (!(e.key in keys)) return;
		e.preventDefault();
		pick(keys[e.key], true);
	};
	const syncFromHash = () => {
		const raw = location.hash.replace(/^#(?:team-)?/, '').toLowerCase();
		if (!raw) return;
		const i = teams.findIndex((t) => t.k.toLowerCase() === raw);
		if (i >= 0) pick(i, false, false);
	};
	/* /teams/#<k> (and older /teams/#team-<k>) opens on that team. */
	onMount(() => {
		syncFromHash();
		window.addEventListener('hashchange', syncFromHash);
		return () => window.removeEventListener('hashchange', syncFromHash);
	});
</script>

<div class="explorer" data-reveal>
	<div class="tabs" role="tablist" aria-label={work.subteams.heading} aria-orientation="vertical">
		{#each teams as t, i (t.k)}
			<button
				type="button"
				role="tab"
				id="tab-{t.k}"
				class="tab"
				aria-selected={active === i}
				aria-controls={t.k}
				tabindex={active === i ? 0 : -1}
				bind:this={tabs[i]}
				onclick={() => pick(i)}
				onkeydown={(e) => onKey(e, i)}
			>
				<span class="ring"><Badge size="100%" prop={t.k} sticker={false} /></span>
				<span class="tab-name">{t.short}</span>
			</button>
		{/each}
	</div>

	{#each teams as t, i (t.k)}
		{@const shownPhotos = visiblePhotos(t.photos)}
		<div id={t.k} class="card panel scroll-mt-24" class:off={active !== i} role="tabpanel" aria-labelledby="tab-{t.k}" tabindex="0">
			<h2 class="name">{t.name}</h2>
			{#if t.line}<p class="line team-line">{t.line}</p>{/if}
			{#if shownPhotos.length}
				<div class="team-photos" class:single={shownPhotos.length === 1}>
					{#each shownPhotos as src, pi (src)}
						<button type="button" class="team-photo" aria-label="View photo fullscreen" onclick={() => openLightbox(shownPhotos, pi)}>
							<img {src} alt="" loading="lazy" decoding="async" onerror={() => (brokenPhotos[src] = true)} />
						</button>
					{/each}
				</div>
			{/if}
			{#if t.k === 'exec'}
				<div class="board-wrap">
					<TeamGrid layout="inset" />
				</div>
			{:else}
				<div class="cols" class:solo={!t.goals.length}>
					<div class="about">
						{#if t.heads.length}
							<p class="people">
								<span class="who">{t.heads.length > 1 ? 'Heads' : 'Head'}</span>
								{#each t.heads as name, idx (name)}{#if idx}{idx === t.heads.length - 1 ? ' and ' : ', '}{/if}{#if linkedinOf(name)}<a href={linkedinOf(name)} target="_blank" rel="noopener noreferrer" class="person-link">{name}</a>{:else}{name}{/if}{/each}
							</p>
						{/if}
						{#if t.leads.length}
							<p class="people">
								<span class="who">{t.leads.length > 1 ? 'Leads' : 'Lead'}</span>
								{#each t.leads as l, idx (l.name)}{#if idx}{idx === t.leads.length - 1 ? ' and ' : ', '}{/if}{#if linkedinOf(l.name)}<a href={linkedinOf(l.name)} target="_blank" rel="noopener noreferrer" class="person-link">{l.name}</a>{:else}{l.name}{/if}{#if l.title}{' '}({l.title}){/if}{/each}
							</p>
						{/if}
						{#if t.meeting}<p class="people"><span class="who">Next meeting</span> {t.meeting}</p>{/if}
						{#if t.code.length}
							<p class="people">
								<span class="who">{work.subteams.codeLabel}</span>
								<span class="code-links">
									{#each t.code as c (c.href)}
										<a href={c.href} target="_blank" rel="noopener noreferrer">{c.label} ↗</a>
									{/each}
								</span>
							</p>
						{/if}
					</div>
					{#if t.goals.length}
						<div class="goals-box">
							<p class="goals-label">{work.subteams.goalsLabel}</p>
							<ol class="goals">
								{#each t.goals as g, n (n)}
									<li><span class="num" aria-hidden="true">{String(n + 1).padStart(2, '0')}</span><span>{g}</span></li>
								{/each}
							</ol>
						</div>
					{/if}
				</div>
			{/if}
		</div>
	{/each}
</div>

<PhotoLightbox photos={lightboxPhotos} bind:index={lightboxIndex} />

<style>
	.explorer { display: grid; gap: clamp(0.75rem, 2svh, 1.25rem); }
	/* list on the left, the picked team on the right (with JS; without it, all stack) */
	@media (min-width: 900px) {
		:global(.js) .explorer { grid-template-columns: minmax(13rem, 17rem) minmax(0, 1fr); align-items: start; }
		:global(.js) .panel { grid-column: 2; grid-row: 1; }
	}

	/* ---- the list of teams ---- */
	.tabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; }
	@media (min-width: 900px) { .tabs { grid-template-columns: minmax(0, 1fr); gap: clamp(0.35rem, 1svh, 0.6rem); } }
	.tab {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		min-width: 0;
		padding: clamp(0.3rem, 0.9svh, 0.5rem) 0.9rem clamp(0.3rem, 0.9svh, 0.5rem) clamp(0.3rem, 0.9svh, 0.5rem);
		border-radius: 999px;
		border: 1.5px solid var(--line);
		background: var(--surface);
		color: var(--muted);
		text-align: left;
		cursor: pointer;
		transition: border-color 0.2s ease, color 0.2s ease, background-color 0.2s ease;
	}
	.tab:hover { border-color: var(--line-strong); color: var(--fg); }
	.tab[aria-selected='true'] { border-color: var(--accent); background: var(--accent-surface); color: var(--fg); }
	.tab:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
	.ring { display: grid; place-items: center; flex: none; width: clamp(2.1rem, min(3.4vw, 5svh), 2.9rem); aspect-ratio: 1; padding: 0.15rem; border-radius: 999px; background: var(--surface-2); border: 1.5px solid var(--line-strong); }
	.tab-name { min-width: 0; font-family: var(--font-sans); font-size: clamp(0.95rem, min(1.35vw, 2.4svh), 1.15rem); font-weight: 700; line-height: 1.2; overflow-wrap: break-word; }
	@media (max-width: 899px) {
		.tab { flex-direction: column; gap: 0.35rem; padding: 0.55rem 0.35rem; border-radius: var(--r-lg); text-align: center; }
		.tab-name { font-size: 0.92rem; }
	}
	/* phones: the teams sit in one row that scrolls sideways, edge to edge */
	@media (max-width: 640px) {
		.tabs {
			display: flex;
			gap: 0.45rem;
			margin-inline: calc(-1 * clamp(1.25rem, 5vw, 4rem));
			padding: 0.2rem clamp(1.25rem, 5vw, 4rem) 0.35rem;
			overflow-x: auto;
			scroll-padding-inline: clamp(1.25rem, 5vw, 4rem);
			scrollbar-width: none;
		}
		.tabs::-webkit-scrollbar { display: none; }
		.tab { flex: none; flex-direction: row; gap: 0.5rem; padding: 0.3rem 0.85rem 0.3rem 0.3rem; border-radius: 999px; text-align: left; }
		.ring { width: 2.1rem; }
	}

	/* ---- the picked team ---- */
	.panel {
		--panel-pad: clamp(1.15rem, min(2.8vw, 4svh), 2.25rem);
		min-width: 0;
		padding: var(--panel-pad);
		overflow: clip;
		background: linear-gradient(180deg, color-mix(in oklab, var(--surface-2) 55%, var(--surface)), var(--surface) 45%);
		border-color: var(--line);
	}
	.panel:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
	:global(.js) .panel.off { display: none; }
	:global(.js) .panel:not(.off) { animation: swap 0.45s var(--ease-out-expo); }
	@keyframes swap {
		from { opacity: 0; transform: translateY(10px); }
		to { opacity: 1; transform: none; }
	}
	.panel + .panel { margin-top: 0.75rem; }
	:global(.js) .panel + .panel { margin-top: 0; }

	.name {
		font-family: var(--font-sans);
		font-size: clamp(1.6rem, min(3vw, 5.4svh), 2.75rem);
		font-weight: 800;
		line-height: 1.1;
		letter-spacing: -0.03em;
		color: var(--fg);
	}
	.code-links {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.85rem;
	}
	.code-links a {
		font-family: var(--font-display);
		font-weight: 600;
		color: var(--accent);
	}
	.code-links a:hover, .code-links a:focus-visible {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.person-link {
		color: var(--fg);
		text-decoration: underline;
		text-decoration-color: var(--line-strong);
		text-underline-offset: 3px;
		transition: color 0.15s ease, text-decoration-color 0.15s ease;
	}
	.person-link:hover, .person-link:focus-visible {
		color: var(--accent);
		text-decoration-color: var(--accent);
	}

	.cols { display: grid; gap: clamp(1rem, 3svh, 1.75rem) clamp(1.5rem, 3vw, 2.75rem); margin-top: clamp(0.9rem, 2.8svh, 1.6rem); }
	@media (min-width: 900px) { .cols:not(.solo) { grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); } }
	.line { font-size: clamp(1.02rem, min(1.4vw, 2.5svh), 1.2rem); line-height: 1.55; text-wrap: balance; color: var(--fg); }
	.team-line { margin-top: 0.4rem; margin-bottom: clamp(0.9rem, 2.2svh, 1.3rem); max-width: 52rem; color: var(--muted); }
	.people { margin-top: clamp(0.6rem, 1.8svh, 0.9rem); font-size: 0.98rem; line-height: 1.5; color: var(--muted); overflow-wrap: anywhere; }
	.about > .people:first-child { margin-top: 0; }
	.who { display: block; font-family: var(--font-sans); font-size: 0.8rem; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: var(--faint); }

	.goals-label { font-family: var(--font-sans); font-size: 0.8rem; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: var(--faint); }
	.goals { display: grid; gap: clamp(0.6rem, 1.8svh, 0.95rem); margin-top: 0.6rem; list-style: none; padding: 0; }
	.goals li { display: flex; align-items: baseline; gap: 0.8rem; min-width: 0; font-size: clamp(0.98rem, min(1.25vw, 2.3svh), 1.08rem); line-height: 1.5; text-wrap: balance; color: var(--fg); }
	.num { flex: none; font-family: var(--font-sans); font-size: 1.2rem; font-weight: 900; letter-spacing: -0.04em; color: var(--accent); }

	.team-photos {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 11.5rem), 1fr));
		gap: 0.75rem;
		margin-top: clamp(1rem, 2.5svh, 1.5rem);
	}
	.team-photos.single {
		max-width: 26rem;
	}
	@media (max-width: 640px) {
		.team-photos:not(.single) {
			display: flex;
			gap: 0.7rem;
			margin-inline: calc(-1 * var(--panel-pad));
			padding-inline: var(--panel-pad);
			overflow-x: auto;
			overscroll-behavior-x: contain;
			scroll-snap-type: x mandatory;
			scroll-padding-inline: var(--panel-pad);
			scrollbar-width: none;
		}
		.team-photos:not(.single)::-webkit-scrollbar {
			display: none;
		}
		.team-photos:not(.single) .team-photo {
			flex: 0 0 84%;
			scroll-snap-align: start;
		}
	}
	.team-photo {
		display: block;
		width: 100%;
		padding: 0;
		aspect-ratio: 4 / 3;
		border-radius: var(--r);
		overflow: hidden;
		background: var(--surface-2);
		border: 1px solid var(--line);
		cursor: zoom-in;
		transition: transform 0.2s ease, border-color 0.2s ease;
	}
	.team-photo:hover {
		transform: translateY(-2px);
		border-color: var(--line-strong);
	}
	.team-photo:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.team-photo img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.board-wrap {
		margin-top: clamp(1rem, 2.6svh, 1.6rem);
	}

	@media (prefers-reduced-motion: reduce) {
		.tab { transition: none; }
		:global(.js) .panel:not(.off) { animation: none; }
	}
</style>
