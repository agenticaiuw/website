<script lang="ts">
	import { site } from '$lib/site';
	import Rail from './Rail.svelte';

	const { photos } = site();

	const fmtDate = (iso?: string) => {
		if (!iso) return '';
		const d = new Date(`${iso}T12:00:00Z`);
		if (Number.isNaN(d.getTime())) return '';
		return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
	};
</script>

{#if photos.items.length}
	<section id="photos" class="slide club-photos scroll-mt-20" aria-labelledby="photos-heading">
		<div class="shell">
			<header class="head" data-reveal>
				<p class="eyebrow accent">On campus at UW–Madison</p>
				<h2 id="photos-heading" class="slide-title">Inside the club</h2>
			</header>
		</div>
		<div class="gallery">
			<Rail>
				{#each photos.items as p (p.key)}
					{@const when = fmtDate(p.takenAt)}
					<li data-reveal class="card photo-item">
						<div class="frame">
							<img src={p.url} alt={p.group} loading="lazy" decoding="async" />
						</div>
						<div class="cap">
							<span class="group">{p.group}</span>
							{#if when}<span class="date">{when}</span>{/if}
						</div>
					</li>
				{/each}
			</Rail>
		</div>
	</section>
{/if}

<style>
	.head {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.gallery {
		--rail-card: clamp(17.5rem, 28vw, 24rem);
	}
	.photo-item {
		display: flex;
		flex-direction: column;
		overflow: hidden;
		padding: 0.5rem;
		transition: transform 0.3s var(--ease-spring), border-color 0.2s ease;
	}
	.photo-item:hover {
		transform: translateY(-3px);
		border-color: var(--line-strong);
	}
	.frame {
		aspect-ratio: 4 / 3;
		border-radius: calc(var(--r-lg) - 0.45rem);
		overflow: hidden;
		background: var(--surface-2);
	}
	.frame img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.cap {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.75rem 0.6rem 0.35rem;
		min-width: 0;
	}
	.group {
		font-family: var(--font-sans);
		font-size: 0.98rem;
		font-weight: 700;
		color: var(--fg);
		overflow-wrap: break-word;
	}
	.date {
		flex-shrink: 0;
		font-size: 0.85rem;
		color: var(--muted);
	}
</style>
