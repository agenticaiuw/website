<script lang="ts">
	import Join from '$lib/sections/Join.svelte';
	import PageNav from '$lib/components/PageNav.svelte';
	import Meta from '$lib/components/Meta.svelte';
	import { site } from '$lib/site';
	import { jsonLd } from '$lib/seo';

	const { pages, join } = site();
	const faqJsonLd = join.faq.length
		? jsonLd({
				'@context': 'https://schema.org',
				'@type': 'FAQPage',
				mainEntity: join.faq.map((item) => ({
					'@type': 'Question',
					name: item.q,
					acceptedAnswer: { '@type': 'Answer', text: item.a }
				}))
			})
		: '';
</script>

<Meta title={pages.join.title} />

<svelte:head>
	{#if faqJsonLd}{@html faqJsonLd}{/if}
</svelte:head>

<div>
	<Join />
	<PageNav />
</div>
