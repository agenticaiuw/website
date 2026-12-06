<script lang="ts">
	import { site } from '$lib/site';
	const { reasons } = site();
	const hasContent = Boolean(reasons.values.length || reasons.eraLabel || reasons.nonprofitHeading);
</script>

{#if hasContent}
	<section id="values" class="slide values scroll-mt-20" aria-labelledby="values-heading">
		<div class="shell">
			{#if reasons.eraLabel || reasons.eraBody}
				<header class="era" data-reveal>
					<p class="eyebrow accent">{reasons.eraLabel || reasons.valuesHeading}</p>
					<h2 id="values-heading" class="slide-title">{reasons.valuesHeading || 'How we work'}</h2>
					{#if reasons.eraBody}<p class="era-body">{reasons.eraBody}</p>{/if}
				</header>
			{:else}
				<h2 id="values-heading" class="slide-title" data-reveal>{reasons.valuesHeading || 'How we work'}</h2>
			{/if}

			{#if reasons.values.length}
				<ul class="val-grid" role="list" data-stagger>
					{#each reasons.values as v, i (v.title)}
						<li data-reveal class="card val-card" class:wide-top={i < 2}>
							<h3>{v.title}</h3>
							<p>{v.body}</p>
						</li>
					{/each}
				</ul>
			{/if}

			{#if reasons.nonprofitHeading && reasons.nonprofitBody}
				<div class="card nonprofit" data-reveal>
					<span class="tag-pill red">Non-profit student org</span>
					<div class="nonprofit-copy">
						<h3>{reasons.nonprofitHeading}</h3>
						<p>{reasons.nonprofitBody}</p>
					</div>
				</div>
			{/if}
		</div>
	</section>
{/if}

<style>
	.era {
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
		max-width: 52rem;
	}
	.era-body {
		margin-top: 0.25rem;
		font-size: clamp(1rem, min(1.35vw, 2.3svh), 1.15rem);
		line-height: 1.55;
		color: var(--muted);
	}
	.val-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: clamp(0.75rem, 1.6svh, 1rem);
		margin-top: clamp(1.25rem, 3.2svh, 2rem);
		list-style: none;
		padding: 0;
	}
	.val-card {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		min-width: 0;
		padding: clamp(1rem, min(1.8vw, 2.8svh), 1.55rem);
		transition: border-color 0.2s ease;
	}
	.val-card:hover {
		border-color: var(--line-strong);
	}
	.val-card h3 {
		font-family: var(--font-sans);
		font-size: clamp(1.1rem, min(1.55vw, 2.8svh), 1.38rem);
		font-weight: 800;
		line-height: 1.18;
		letter-spacing: -0.02em;
	}
	.val-card p {
		font-size: clamp(0.95rem, min(1.1vw, 2.05svh), 1.03rem);
		line-height: 1.52;
		color: var(--muted);
	}
	@media (min-width: 1024px) {
		.val-grid {
			grid-template-columns: repeat(6, minmax(0, 1fr));
		}
		.val-card {
			grid-column: span 2;
		}
		.val-card.wide-top {
			grid-column: span 3;
		}
	}
	@media (max-width: 640px) {
		.val-grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	.nonprofit {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.75rem;
		margin-top: clamp(1rem, 2.4svh, 1.5rem);
		padding: clamp(1.1rem, min(2vw, 3svh), 1.65rem);
		background: linear-gradient(135deg, var(--accent-surface), var(--surface) 68%);
		border-color: var(--accent-border);
	}
	.nonprofit-copy {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		max-width: 58rem;
	}
	.nonprofit h3 {
		font-family: var(--font-sans);
		font-size: clamp(1.15rem, min(1.7vw, 3svh), 1.45rem);
		font-weight: 800;
		line-height: 1.2;
		letter-spacing: -0.02em;
	}
	.nonprofit p {
		font-size: clamp(0.95rem, min(1.15vw, 2.1svh), 1.05rem);
		line-height: 1.55;
		color: var(--muted);
	}
</style>
