<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import { initMotion } from '$lib/motion';
	import { fly } from 'svelte/transition';
	import { expoOut } from 'svelte/easing';
	import '../app.css';
	import Nav from '$lib/components/Nav.svelte';
	import CursorMark from '$lib/components/CursorMark.svelte';
	import SocialIcon from '$lib/components/SocialIcon.svelte';
	import EmailLink from '$lib/components/EmailLink.svelte';
	import NewsletterForm from '$lib/components/NewsletterForm.svelte';
	import { provideSite } from '$lib/site';

	let { children, data } = $props();
	provideSite(() => data.site);
	const { club, social, contact, newsletter, memberHub } = $derived(data.site);

	let still = $state(false);
	onMount(() => {
		const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
		still = mq.matches;
		const on = () => (still = mq.matches);
		mq.addEventListener('change', on);
		return () => mq.removeEventListener('change', on);
	});

	/* Re-run scroll choreography after every navigation: the keyed <main> swaps
	   the whole subtree, so the previous page's triggers are stale. */
	$effect(() => {
		page.url.pathname;
		let dispose: (() => void) | undefined;
		let cancelled = false;

		tick().then(() => {
			if (cancelled) return;
			try {
				dispose = initMotion();
			} catch (err) {
				/* Motion is decoration. If it fails, drop the `js` flag so the CSS
				   fallback renders every section fully visible. */
				console.error('[motion] init failed, revealing all content', err);
				document.documentElement.classList.remove('js');
			}
		});

		return () => {
			cancelled = true;
			dispose?.();
		};
	});

</script>

<svelte:head>
	<link rel="canonical" href="https://agenticaiuw.com{page.url.pathname}" />
</svelte:head>

<Nav />

{#key page.url.pathname}
	<main
		in:fly={{ y: still ? 0 : 14, duration: still ? 0 : 420, easing: expoOut }}
	>
		{@render children()}
	</main>
{/key}

<footer class="site-footer">
	<div class="shell">
		<div class="footer-grid">
			<div class="f-brand">
				<a href="/" class="f-logo"><CursorMark size={34} /><span>{club.name}</span></a>
				<p class="f-motto">{club.motto}</p>
				<p class="f-meta">{club.university}</p>
			</div>

			<div>
				<h2 class="f-head">Club</h2>
				<ul class="f-list">
					<li><a href="/hive/" class="f-link">Hive</a></li>
					<li><a href="/teams/" class="f-link">Teams</a></li>
					<li><a href="/events/" class="f-link">Events</a></li>
					<li><a href="/partners/" class="f-link">Partners</a></li>
					<li><a href="/join/" class="f-link">Join</a></li>
				</ul>
			</div>

			<div>
				<h2 class="f-head">Follow</h2>
				<ul class="f-list">
					{#each social as s (s.name)}
						<li>
							{#if s.href}
								<a href={s.href} target="_blank" rel="noopener noreferrer" class="f-link">
									<SocialIcon name={s.name} />
									{s.name}
								</a>
							{:else}
								<span class="f-link off" title="URL not set yet">
									<SocialIcon name={s.name} />
									{s.name}
								</span>
							{/if}
						</li>
					{/each}
				</ul>
			</div>

			<div class="f-contact">
				<h2 class="f-head">{contact.heading}</h2>
				<p>{contact.lede}</p>
				<span class="f-email"><EmailLink email={contact.email} class="font-semibold" /></span>
			</div>
		</div>

		<NewsletterForm text={newsletter} />

		<div class="f-bottom">
			<span>© {new Date().getFullYear()} {club.name}. Founded {club.founded}.</span>
			{#if memberHub.href}
				<a href={memberHub.href} target="_blank" rel="noopener noreferrer" class="f-link">{memberHub.label} ↗</a>
			{/if}
		</div>
	</div>
</footer>

<style>
	.site-footer {
		border-top: 1px solid var(--line);
		padding: clamp(2.5rem, 6svh, 4rem) 0 clamp(2rem, 4svh, 2.75rem);
		margin-top: clamp(1rem, 3svh, 2rem);
	}
	.footer-grid {
		display: grid;
		grid-template-columns: minmax(14rem, 1.5fr) repeat(2, minmax(7.5rem, 0.85fr)) minmax(13rem, 1.2fr);
		gap: 2rem clamp(1.5rem, 3vw, 3rem);
		margin-bottom: clamp(2rem, 4svh, 2.75rem);
	}
	.f-brand { display: flex; flex-direction: column; gap: 0.65rem; max-width: 21rem; }
	.f-logo { display: inline-flex; align-items: center; gap: 0.65rem; font-family: var(--font-display); font-size: 1.2rem; font-weight: 700; line-height: 1.2; }
	.f-motto { font-size: 0.94rem; line-height: 1.5; text-wrap: balance; color: var(--fg); }
	.f-meta { font-size: 0.88rem; line-height: 1.5; color: var(--muted); }
	.f-head { font-size: 0.92rem; font-weight: 700; color: var(--fg); }
	.f-list { display: grid; gap: 0.55rem; margin-top: 0.85rem; list-style: none; padding: 0; }
	.f-link { display: inline-flex; align-items: center; gap: 0.55rem; font-size: 0.92rem; color: var(--muted); transition: color 0.16s ease; }
	.f-link:hover { color: var(--fg); }
	.f-link.off { color: var(--faint); }
	.f-contact p { margin-top: 0.85rem; font-size: 0.92rem; line-height: 1.55; text-wrap: balance; color: var(--muted); }
	.f-email { display: inline-block; margin-top: 0.6rem; color: var(--accent); font-size: 0.92rem; }
	.f-bottom {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1.5rem;
		margin-top: 1.75rem;
		padding-top: 1.25rem;
		border-top: 1px solid var(--line);
		font-size: 0.88rem;
		color: var(--faint);
	}
	@media (max-width: 900px) {
		.footer-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	}
	@media (max-width: 560px) {
		.footer-grid { grid-template-columns: minmax(0, 1fr); }
	}
</style>
