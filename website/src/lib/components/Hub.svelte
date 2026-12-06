<script lang="ts">
	import AgentGraph from './AgentGraph.svelte';
	import Badge from './Badge.svelte';
	import PhotoLightbox from './PhotoLightbox.svelte';
	import Rail from './Rail.svelte';
	import { richHtml, site } from '$lib/site';

	const { club, vision, project, work, photos, whoWeAre, events, join, stats, press, partners } = site();
	/* The headline's runs cut into words, so each word can come up on its own. */
	const words = (t: string) => t.split(/(\s+)/);

	const hiveTeams = work.subteams.items.filter((t: { k: string; line: string }) => t.k !== 'exec' && t.k !== 'business' && t.line.trim().length > 0);
	const communal = events.recurring?.[0] ?? null;

	let brokenPhotos = $state<Record<string, boolean>>({});
	const visiblePhotos = $derived(
		photos.items
			.map((p: { url: string }) => p.url)
			.filter((src: string) => !brokenPhotos[src])
	);
	let lightboxIndex = $state<number | null>(null);
	let expandedWho = $state<Record<string, boolean>>({});
</script>

<!-- 1. Hero: claim + vision + direct actions -->
<section class="slide hero">
	<div class="graph" aria-hidden="true"><AgentGraph /></div>
	<div class="fade" aria-hidden="true"></div>

	<!-- The nav bar already shows the club's name, so the h1 says it to search engines and screen readers only. -->
	<header class="shell hero-inner" data-hero>
		<h1 class="headline"><span class="sr-only">{`${club.name}: `}</span>{#each vision.labelRuns as r, i (i)}{#each words(r.t) as w, j (j)}{#if w.trim()}<span class="word" class:hl={r.strong} data-word>{w}</span>{:else}{w}{/if}{/each}{/each}</h1>
		<p class="vision-text" data-hero-after>
			{#each vision.runs as r, i (i)}{#if r.strong}<strong>{r.t}</strong>{:else}{r.t}{/if}{#if r.cite}<sup class="vision-cite"><a href={vision.source.href} target="_blank" rel="noopener noreferrer" aria-label="Source: {vision.source.label} (opens in a new tab)">[1]</a></sup>{/if}{/each}
		</p>
	</header>

	<div class="cue" aria-hidden="true" data-cue>
		<span data-hero-after>
			<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
		</span>
	</div>
</section>

<!-- 2. Proof of work first: Hive + project teams -->
<section class="home-band hive-band" aria-labelledby="home-hive-heading">
	<div class="shell">
		<div class="card hive-card" data-reveal>
			<div class="hive-top">
				<div class="hive-id">
					<img src="/images/hive-icon.png" alt="" width="64" height="64" class="hive-mark" />
					<div>
						<p class="eyebrow">{project.eyebrow}</p>
						<h2 id="home-hive-heading" class="section-h">{project.title}</h2>
					</div>
				</div>
				<div class="hive-ctas">
					<a href="/hive/" class="btn btn-red btn-sm">{project.title} <span aria-hidden="true">→</span></a>
				</div>
			</div>

			{#if project.description?.length}
				<div class="hive-desc">
					{#each project.description as para, i (i)}
						<p>{@html richHtml(para)}</p>
					{/each}
				</div>
			{/if}

			<p class="hive-goal">{@html richHtml(project.goal)}</p>

			{#if project.semester?.length}
				<div class="hive-semester">
					{#if project.semesterLabel}<p class="eyebrow">{project.semesterLabel}</p>{/if}
					<ul class="hive-semester-list" role="list">
						{#each project.semester as point, i (i)}
							<li>{point}</li>
						{/each}
					</ul>
				</div>
			{/if}

			{#if hiveTeams.length}
				<ul class="hive-teams-list" role="list">
					{#each hiveTeams as t (t.k)}
						<li>
							<a href="/teams/#{t.k}" class="hive-team-row">
								<span class="pill-badge" aria-hidden="true"><Badge size="100%" prop={t.k} sticker={false} /></span>
								<span class="hive-team-copy">
									<strong>{t.short}</strong>
									<span>{t.line}</span>
								</span>
							</a>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</div>
</section>

<!-- 3. Real people in the room (photos) + Who we are (verbatim from Hub) -->
{#if visiblePhotos.length || whoWeAre.intro.length || whoWeAre.sections.length}
	<section class="home-band who-band" aria-labelledby="who-heading">
		{#if visiblePhotos.length}
			<div class="photos-bleed" data-reveal>
				<Rail>
					{#each visiblePhotos as src, pi (src)}
						<li class="photo-item">
							<button type="button" class="photo-tile" aria-label="View photo fullscreen" onclick={() => (lightboxIndex = pi)}>
								<img {src} alt="" loading="lazy" decoding="async" onerror={() => (brokenPhotos[src] = true)} />
							</button>
						</li>
					{/each}
				</Rail>
			</div>
		{/if}

		{#if whoWeAre.intro.length || whoWeAre.sections.length}
			<div class="shell who-content">
				<div class="who-top">
					<div class="who-top-text">
						{#if whoWeAre.title}
							<h2 id="who-heading" class="section-h" data-reveal>{whoWeAre.title}</h2>
						{/if}

						{#if whoWeAre.intro.length}
							<div class="who-intro" data-reveal>
								{#each whoWeAre.intro as para, i (i)}
									<p>{para}</p>
								{/each}
							</div>
						{/if}
					</div>

					<div class="who-era-pics" data-reveal>
						<figure>
							<img src="/images/jobs-wozniak.jpg" alt="Steve Jobs in the early days of Apple" loading="lazy" decoding="async" />
							<figcaption>Steve Jobs, early Apple</figcaption>
						</figure>
						<figure>
							<img src="/images/gates-allen.jpg" alt="Paul Allen and Bill Gates in the early days of Microsoft" loading="lazy" decoding="async" />
							<figcaption>Paul Allen and Bill Gates, early Microsoft</figcaption>
						</figure>
					</div>
				</div>

				{#if whoWeAre.sections.length}
					<div class="who-grid" data-stagger>
						{#each whoWeAre.sections as sec, i (sec.heading)}
							{@const hasMore = sec.paragraphs.length > 1 || sec.paragraphs[0].length > 170}
							{@const isOpen = !!expandedWho[sec.heading]}
							<article class="card who-card" class:span-full={whoWeAre.sections.length % 2 === 1 && i === whoWeAre.sections.length - 1} data-reveal>
								{#if hasMore}
									<button
										type="button"
										class="who-head-btn"
										aria-expanded={isOpen}
										aria-label="{isOpen ? 'Collapse' : 'Expand'} {sec.heading}"
										onclick={() => (expandedWho[sec.heading] = !isOpen)}
									>
										<h3>{sec.heading}</h3>
										<span class="who-glass-arrow" class:open={isOpen} aria-hidden="true">
											<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
										</span>
									</button>
								{:else}
									<h3>{sec.heading}</h3>
								{/if}
								{#if hasMore && !isOpen}
									<p class="who-clamp">{sec.paragraphs.join(' ')}</p>
								{:else}
									{#each sec.paragraphs as p, pi (pi)}
										<p>{p}</p>
									{/each}
								{/if}
							</article>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	</section>
{/if}

<!-- 4. Open typographic stats + in-person & press strip (no stacked boxes) -->
<section class="home-band proof-band" aria-label="Community">
	<div class="shell proof-open">
		{#if stats.items.length}
			<dl class="stats-strip" data-reveal>
				{#each stats.items as s (s.label)}
					<div class="stat-cell">
						<dt>{s.label}</dt>
						<dd>{#if s.approx}<span class="approx" aria-hidden="true">~</span><span class="sr-only">nearly </span>{/if}<span data-count={s.n}>{s.n}</span></dd>
					</div>
				{/each}
			</dl>
		{/if}

		<div class="proof-cols" data-reveal>
			{#if communal}
				<div class="proof-col">
					<span class="eyebrow">{[communal.kind, communal.cadence, communal.time].filter(Boolean).join(' · ')}</span>
					<h2 class="proof-heading">{communal.name}</h2>
					{#if communal.location}<p class="proof-text">{communal.location}</p>{/if}
					{#if join.eligibility}<p class="proof-text muted">{join.eligibility}</p>{/if}
					<a href="/teams/" class="proof-link">Teams <span aria-hidden="true">→</span></a>
				</div>
			{/if}

			<div class="proof-col">
				<span class="eyebrow">{press.eyebrow} · {press.name}</span>
				<a href={press.href} target="_blank" rel="noopener noreferrer" class="press-headline">
					{press.headline} <span aria-hidden="true">↗</span>
				</a>
				{#if partners.supporters.length}
					<div class="proof-supporters">
						<span class="eyebrow">{partners.supportersHeading}</span>
						<ul class="supporter-list" role="list">
							{#each partners.supporters as sup (sup.name)}
								<li>
									<strong>{sup.name}</strong>{#if sup.role}<span> · {sup.role}</span>{/if}
								</li>
							{/each}
						</ul>
						<a href="/partners/" class="proof-link">Partners <span aria-hidden="true">→</span></a>
					</div>
				{/if}
			</div>
		</div>
	</div>
</section>

<PhotoLightbox photos={visiblePhotos} bind:index={lightboxIndex} />

<style>
	/* ---- 1. Hero ---- */
	.hero {
		isolation: isolate;
		overflow: clip;
		text-align: center;
	}
	.graph { position: absolute; inset: 0; z-index: -2; opacity: 0.55; }
	.fade {
		position: absolute;
		inset: 0;
		z-index: -1;
		pointer-events: none;
		background:
			radial-gradient(60% 55% at 50% 45%, rgb(var(--glow) / 0.1), transparent 70%),
			radial-gradient(120% 85% at 50% 45%, transparent 0%, color-mix(in oklab, var(--bg) 70%, transparent) 55%, var(--bg) 100%);
	}
	.hero-inner { display: flex; flex-direction: column; align-items: center; transform-origin: 50% 40%; }
	.headline {
		font-family: var(--font-sans);
		font-size: clamp(2rem, min(7.2vw, 9.2svh), 5.6rem);
		max-width: 18ch;
		font-weight: 900;
		line-height: 0.96;
		letter-spacing: -0.038em;
		text-transform: uppercase;
		text-wrap: balance;
		color: var(--fg);
		text-shadow: 0 0.04em 0.5em rgb(0 0 0 / 0.35);
	}
	.word { display: inline-block; }
	.word.hl { color: var(--accent); }
	.vision-text {
		margin-top: clamp(1.25rem, 3.6svh, 2.25rem);
		max-width: 44rem;
		font-family: var(--font-sans);
		font-size: clamp(1.1rem, min(1.7vw, 2.9svh), 1.5rem);
		font-weight: 500;
		line-height: 1.45;
		color: var(--fg);
	}
	.vision-text strong { font-weight: 800; }
	.vision-cite { font-size: 0.5em; line-height: 0; margin-left: 0.1em; }
	.vision-cite a { color: var(--muted); }
	.vision-cite a:hover, .vision-cite a:focus-visible { color: var(--accent); }
	.cue {
		position: absolute;
		inset-inline: 0;
		bottom: clamp(0.75rem, 3.5svh, 1.75rem);
		width: fit-content;
		margin-inline: auto;
		color: var(--muted);
	}
	.cue span { display: block; animation: nudge 2.4s ease-in-out infinite; }
	@keyframes nudge {
		0%, 100% { transform: translateY(0); opacity: 0.6; }
		50% { transform: translateY(6px); opacity: 1; }
	}

	/* ---- Shared home bands ---- */
	.home-band {
		padding-block: clamp(2.5rem, 6svh, 4.75rem);
	}
	.section-h {
		font-family: var(--font-sans);
		font-size: clamp(1.75rem, min(3.4vw, 5.5svh), 3rem);
		font-weight: 900;
		line-height: 1.05;
		letter-spacing: -0.03em;
		color: var(--fg);
	}

	/* ---- 2. Hive proof-of-work card ---- */
	.hive-card {
		padding: clamp(1.4rem, 3.2vw, 2.5rem);
		background: linear-gradient(140deg, var(--accent-surface), var(--surface) 62%);
		border-color: var(--accent-border);
	}
	.hive-top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 1rem 1.5rem;
	}
	.hive-id {
		display: flex;
		align-items: center;
		gap: 1rem;
	}
	.hive-mark {
		width: clamp(3rem, 5vw, 4rem);
		height: clamp(3rem, 5vw, 4rem);
		border-radius: 14px;
		object-fit: cover;
		border: 1px solid var(--line-strong);
		flex: none;
	}
	.hive-ctas {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
	}
	.hive-desc {
		display: grid;
		gap: 0.6rem;
		margin-top: clamp(1.2rem, 3svh, 1.85rem);
		max-width: 52rem;
		font-size: clamp(1.02rem, 1.35vw, 1.18rem);
		line-height: 1.55;
		color: var(--fg);
	}
	.hive-goal {
		margin-top: clamp(0.85rem, 2svh, 1.25rem);
		max-width: 52rem;
		font-size: clamp(1.08rem, min(1.75vw, 2.8svh), 1.45rem);
		line-height: 1.48;
		color: var(--muted);
	}
	.hive-goal :global(strong) {
		color: var(--fg);
		font-weight: 800;
	}
	.hive-semester {
		margin-top: clamp(1.25rem, 2.8svh, 1.8rem);
		padding-top: clamp(1rem, 2.2svh, 1.4rem);
		border-top: 1px solid var(--line);
	}
	.hive-semester-list {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.85rem 1.25rem;
		margin-top: 0.65rem;
		padding: 0;
		list-style: none;
		font-size: 0.94rem;
		line-height: 1.5;
		color: var(--muted);
	}
	.hive-semester-list li {
		position: relative;
		padding-left: 1rem;
	}
	.hive-semester-list li::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0.55em;
		width: 0.36rem;
		height: 0.36rem;
		border-radius: 999px;
		background: var(--accent);
	}
	@media (max-width: 780px) {
		.hive-semester-list {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	.hive-teams-list {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr));
		gap: 0.65rem;
		margin-top: clamp(1.1rem, 2.5svh, 1.6rem);
		padding: clamp(1rem, 2.2svh, 1.35rem) 0 0;
		border-top: 1px solid var(--line);
		list-style: none;
	}
	.hive-team-row {
		display: flex;
		align-items: flex-start;
		gap: 0.7rem;
		padding: 0.75rem 0.9rem;
		border-radius: var(--r);
		border: 1px solid var(--line);
		background: color-mix(in oklab, var(--surface) 75%, transparent);
		transition: border-color 0.18s ease, background-color 0.18s ease;
	}
	.hive-team-row:hover {
		border-color: var(--accent);
		background: var(--surface-2);
	}
	.pill-badge {
		display: grid;
		place-items: center;
		width: 2.15rem;
		height: 2.15rem;
		padding: 0.12rem;
		border-radius: 999px;
		background: var(--surface-2);
		border: 1px solid var(--line);
		flex: none;
		margin-top: 0.05rem;
	}
	.hive-team-copy {
		display: grid;
		gap: 0.18rem;
		min-width: 0;
	}
	.hive-team-copy strong {
		font-family: var(--font-sans);
		font-size: 0.95rem;
		font-weight: 800;
		color: var(--fg);
	}
	.hive-team-copy span {
		font-size: 0.88rem;
		line-height: 1.45;
		color: var(--muted);
	}

	/* ---- 3. Photos rail + Who we are ---- */
	.photos-bleed {
		--rail-card: clamp(15.5rem, 26vw, 22rem);
		margin-bottom: clamp(2.5rem, 6svh, 4.25rem);
	}
	.photo-item {
		list-style: none;
	}
	.photo-tile {
		display: block;
		width: 100%;
		padding: 0;
		aspect-ratio: 4 / 3;
		border-radius: var(--r-lg);
		overflow: hidden;
		border: 1px solid var(--line);
		background: var(--surface-2);
		cursor: zoom-in;
		transition: transform 0.2s ease, border-color 0.2s ease;
	}
	.photo-tile:hover {
		transform: translateY(-2px);
		border-color: var(--line-strong);
	}
	.photo-tile:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.photo-tile img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.who-top {
		display: grid;
		grid-template-columns: minmax(0, 1fr) clamp(14rem, 23vw, 18.5rem);
		gap: clamp(1.5rem, 3.5vw, 3rem);
		align-items: center;
	}
	.who-top-text {
		min-width: 0;
	}
	.who-intro {
		display: grid;
		gap: 0.95rem;
		max-width: 50rem;
		margin-top: clamp(1rem, 2.4svh, 1.5rem);
		font-size: clamp(1.02rem, 1.35vw, 1.18rem);
		line-height: 1.65;
		color: var(--fg);
	}
	.who-era-pics {
		display: grid;
		gap: 0.85rem;
		min-width: 0;
	}
	.who-era-pics figure {
		display: grid;
		gap: 0.4rem;
		margin: 0;
		min-width: 0;
	}
	.who-era-pics figcaption {
		font-size: 0.8rem;
		line-height: 1.35;
		color: var(--faint, var(--muted));
	}
	.who-era-pics img {
		display: block;
		width: 100%;
		aspect-ratio: 3 / 2;
		object-fit: cover;
		border-radius: var(--r);
		border: 1px solid var(--line);
		background: var(--surface-2);
		opacity: 0.92;
	}
	@media (max-width: 900px) {
		.who-top {
			grid-template-columns: minmax(0, 1fr);
		}
		.who-era-pics {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			max-width: 30rem;
		}
	}
	.who-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		align-items: start;
		gap: clamp(0.85rem, 1.8vw, 1.25rem);
		margin-top: clamp(1.5rem, 3.5svh, 2.4rem);
	}
	.who-card {
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
		padding: clamp(1.2rem, 2.2vw, 1.75rem);
		min-width: 0;
	}
	.who-card.span-full {
		grid-column: 1 / -1;
	}
	.who-card h3 {
		font-family: var(--font-sans);
		font-size: clamp(1.1rem, 1.55vw, 1.35rem);
		font-weight: 800;
		line-height: 1.2;
		letter-spacing: -0.02em;
		color: var(--fg);
	}
	.who-card p {
		font-size: clamp(0.95rem, 1.1vw, 1.02rem);
		line-height: 1.6;
		color: var(--muted);
	}
	.who-clamp {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		overflow: hidden;
	}
	.who-head-btn {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.75rem;
		width: 100%;
		padding: 0;
		border: 0;
		background: transparent;
		text-align: left;
		cursor: pointer;
	}
	.who-head-btn:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 4px;
		border-radius: 8px;
	}
	.who-glass-arrow {
		flex: none;
		display: grid;
		place-items: center;
		width: 2rem;
		height: 2rem;
		border-radius: 999px;
		border: 1px solid rgb(255 255 255 / 0.16);
		background: linear-gradient(160deg, rgb(255 255 255 / 0.14), rgb(255 255 255 / 0.04));
		color: var(--fg);
		backdrop-filter: blur(14px) saturate(160%);
		-webkit-backdrop-filter: blur(14px) saturate(160%);
		box-shadow:
			inset 0 1px 0 rgb(255 255 255 / 0.24),
			inset 0 -1px 0 rgb(0 0 0 / 0.2),
			0 4px 12px rgb(0 0 0 / 0.35);
		transition: transform 0.22s var(--ease-spring), background 0.18s ease, border-color 0.18s ease;
	}
	.who-head-btn:hover .who-glass-arrow {
		border-color: rgb(255 255 255 / 0.28);
		background: linear-gradient(160deg, rgb(255 255 255 / 0.22), rgb(255 255 255 / 0.07));
		transform: scale(1.06);
	}
	.who-glass-arrow svg {
		transition: transform 0.28s var(--ease-spring);
	}
	.who-glass-arrow.open svg {
		transform: rotate(180deg);
	}
	@media (max-width: 780px) {
		.who-grid {
			grid-template-columns: minmax(0, 1fr);
		}
		.who-card.span-full {
			grid-column: auto;
		}
	}

	/* ---- 4. Open typographic stats + in-person & press strip ---- */
	.proof-band {
		padding-top: clamp(1rem, 3svh, 2rem);
		padding-bottom: clamp(2.5rem, 6svh, 4.5rem);
	}
	.proof-open {
		display: grid;
		gap: clamp(2rem, 4.5svh, 3.25rem);
	}
	.stats-strip {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 1.25rem 2rem;
		padding-block: clamp(1.5rem, 3.2svh, 2.25rem);
		border-block: 1px solid var(--line);
	}
	.stat-cell {
		display: flex;
		flex-direction: column-reverse;
		gap: 0.2rem;
		min-width: 0;
	}
	.stat-cell dd {
		font-family: var(--font-sans);
		font-size: clamp(2rem, 3.4vw, 2.85rem);
		font-weight: 900;
		line-height: 1.02;
		letter-spacing: -0.04em;
		font-variant-numeric: tabular-nums;
		color: var(--fg);
	}
	.stat-cell dt {
		font-size: 0.9rem;
		line-height: 1.35;
		color: var(--muted);
	}
	.approx { margin-right: 0.04em; color: var(--muted); font-weight: 700; }
	@media (max-width: 720px) {
		.stats-strip {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	.proof-cols {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: clamp(1.75rem, 4vw, 3.5rem);
		align-items: start;
	}
	.proof-col {
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
		min-width: 0;
	}
	.proof-col + .proof-col {
		padding-left: clamp(1.5rem, 3.5vw, 3rem);
		border-left: 1px solid var(--line);
	}
	@media (max-width: 780px) {
		.proof-cols {
			grid-template-columns: minmax(0, 1fr);
		}
		.proof-col + .proof-col {
			padding-left: 0;
			padding-top: 1.75rem;
			border-left: 0;
			border-top: 1px solid var(--line);
		}
	}
	.proof-heading {
		font-family: var(--font-sans);
		font-size: clamp(1.35rem, 2.1vw, 1.8rem);
		font-weight: 800;
		letter-spacing: -0.02em;
		line-height: 1.15;
		color: var(--fg);
	}
	.proof-text {
		font-size: 0.96rem;
		line-height: 1.55;
		color: var(--fg);
	}
	.proof-text.muted {
		color: var(--muted);
	}
	.press-headline {
		font-family: var(--font-sans);
		font-size: clamp(1.1rem, 1.55vw, 1.3rem);
		font-weight: 750;
		line-height: 1.35;
		color: var(--fg);
		transition: color 0.16s ease;
	}
	.press-headline:hover {
		color: var(--accent);
	}
	.proof-supporters {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		margin-top: 0.85rem;
		padding-top: 1rem;
		border-top: 1px solid var(--line);
	}
	.supporter-list {
		display: grid;
		gap: 0.35rem;
		padding: 0;
		margin: 0;
		list-style: none;
		font-size: 0.94rem;
		line-height: 1.45;
		color: var(--muted);
	}
	.supporter-list strong {
		color: var(--fg);
		font-weight: 700;
	}
	.proof-link {
		margin-top: 0.25rem;
		font-size: 0.94rem;
		font-weight: 600;
		color: var(--accent);
		align-self: flex-start;
	}
	.proof-link:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	@media (prefers-reduced-motion: reduce) {
		.cue span { animation: none; }
	}
</style>
