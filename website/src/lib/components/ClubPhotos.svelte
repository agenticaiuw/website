<script lang="ts">
	import { site } from '$lib/site';
	import Rail from './Rail.svelte';

	const { photos } = site();
</script>

{#if photos.items.length}
	<section id="photos" class="club-photos" aria-label="Photos">
		<div class="gallery">
			<Rail>
				{#each photos.items as p (p.key)}
					<li data-reveal class="card photo-item">
						<div class="frame">
							<img src={p.url} alt="" loading="lazy" decoding="async" />
						</div>
					</li>
				{/each}
			</Rail>
		</div>
	</section>
{/if}

<style>
	.club-photos {
		padding-block: 0 clamp(1.5rem, 5svh, 4rem);
	}
	.gallery {
		--rail-card: clamp(17.5rem, 28vw, 24rem);
	}
	.photo-item {
		display: flex;
		flex-direction: column;
		overflow: hidden;
		padding: 0.45rem;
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
</style>
