<script lang="ts">
	import Hive from '$lib/sections/Hive.svelte';
	import PageNav from '$lib/components/PageNav.svelte';
	import Meta from '$lib/components/Meta.svelte';
	import { hiveProject, jsonLd } from '$lib/seo';
	import { site } from '$lib/site';

	const c = site();
	const { pages } = c;
	const hiveJsonLd = jsonLd({ '@context': 'https://schema.org', ...hiveProject(c) });
</script>

<Meta title={pages.hive.title} />

<svelte:head>
	{@html hiveJsonLd}
</svelte:head>

<div>
	<Hive />
	<PageNav />
</div>
