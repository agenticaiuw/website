<script lang="ts">
	let {
		photos = [],
		index = $bindable<number | null>(null)
	}: {
		photos: string[];
		index: number | null;
	} = $props();

	const open = $derived(index !== null && index >= 0 && index < photos.length);
	const current = $derived(open && index !== null ? photos[index] : '');
	const many = $derived(photos.length > 1);

	const close = () => {
		index = null;
	};
	const step = (delta: number) => {
		if (index === null || !photos.length) return;
		index = (index + delta + photos.length) % photos.length;
	};

	const onKeydown = (e: KeyboardEvent) => {
		if (!open) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			close();
		} else if (many && e.key === 'ArrowRight') {
			e.preventDefault();
			step(1);
		} else if (many && e.key === 'ArrowLeft') {
			e.preventDefault();
			step(-1);
		}
	};
</script>

<svelte:window onkeydown={onKeydown} />

{#if open && current}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="lb-backdrop"
		role="dialog"
		aria-modal="true"
		aria-label="Photo viewer"
		tabindex="-1"
		onclick={(e) => {
			if (e.target === e.currentTarget) close();
		}}
		onkeydown={(e) => e.key === 'Escape' && close()}
	>
		<button type="button" class="lb-btn lb-close" aria-label="Close photo" onclick={close}>
			<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
				<path d="M18 6 6 18M6 6l12 12" />
			</svg>
		</button>

		{#if many}
			<button type="button" class="lb-btn lb-nav lb-prev" aria-label="Previous photo" onclick={() => step(-1)}>
				<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="m15 18-6-6 6-6" />
				</svg>
			</button>
		{/if}

		<img src={current} alt="" class="lb-img" />

		{#if many}
			<button type="button" class="lb-btn lb-nav lb-next" aria-label="Next photo" onclick={() => step(1)}>
				<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="m9 18 6-6-6-6" />
				</svg>
			</button>
		{/if}
	</div>
{/if}

<style>
	.lb-backdrop {
		position: fixed;
		inset: 0;
		z-index: 9999;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: clamp(1rem, 4vw, 3rem);
		background: rgb(0 0 0 / 0.88);
		backdrop-filter: blur(8px);
		-webkit-backdrop-filter: blur(8px);
	}
	.lb-img {
		display: block;
		max-width: min(92vw, 1280px);
		max-height: 88svh;
		width: auto;
		height: auto;
		object-fit: contain;
		border-radius: var(--r);
		box-shadow: 0 24px 64px rgb(0 0 0 / 0.7);
	}
	.lb-btn {
		position: fixed;
		display: grid;
		place-items: center;
		width: 2.75rem;
		height: 2.75rem;
		border-radius: 999px;
		border: 1.5px solid rgb(255 255 255 / 0.25);
		background: rgb(20 18 17 / 0.78);
		color: #fff;
		cursor: pointer;
		transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.15s ease;
	}
	.lb-btn:hover {
		background: rgb(40 36 34 / 0.95);
		border-color: rgb(255 255 255 / 0.55);
	}
	.lb-btn:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.lb-close {
		top: clamp(0.9rem, 2.5vw, 1.5rem);
		right: clamp(0.9rem, 2.5vw, 1.5rem);
	}
	.lb-nav {
		top: 50%;
		transform: translateY(-50%);
	}
	.lb-prev {
		left: clamp(0.75rem, 2.5vw, 1.5rem);
	}
	.lb-next {
		right: clamp(0.75rem, 2.5vw, 1.5rem);
	}
</style>
